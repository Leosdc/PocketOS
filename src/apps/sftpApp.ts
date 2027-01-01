import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PocketKernel } from "../kernel/kernel.js";
import { normalizeVfsPath } from "../kernel/vfs.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

interface PaneEntry {
  name: string;
  type: "dir" | "file";
  size: number;
  fullPath: string;
}

export class SftpManagerApp implements WindowApp {
  public readonly appType = "sftp";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;
  private readonly isNativeLinux = process.platform === "linux" && process.env.POCKETOS_NATIVE === "1";

  private activePane: "local" | "remote" = "local";
  private localSource: "host" | "vfs" = "host";
  private hostDir: string = os.homedir();
  private vfsDir: string;
  private remoteDir = "/";
  private localEntries: PaneEntry[] = [];
  private remoteEntries: PaneEntry[] = [];
  private localSel = 0;
  private remoteSel = 0;
  private localScroll = 0;
  private remoteScroll = 0;
  private busy = false;
  private status = "Tab: painel | H: PC Real/VFS | Duplo clique abre/transfere";

  constructor(kernel: PocketKernel, actions: DesktopActions) {
    this.kernel = kernel;
    this.actions = actions;
    this.vfsDir = kernel.homeDir;
    const ssh = actions.getSshSession();
    if (ssh) this.remoteDir = ssh.info.homeDir;
    void this.refreshAll();
  }

  private get currentLocalDir(): string {
    return this.localSource === "host" ? this.hostDir : this.vfsDir;
  }

  private set currentLocalDir(value: string) {
    if (this.localSource === "host") this.hostDir = value;
    else this.vfsDir = value;
  }

  public getTitle(): string {
    const ssh = this.actions.getSshSession();
    const origin = this.localSource === "host" ? "PC Real" : "VFS";
    return ssh ? `SFTP (${origin} <-> ${ssh.label})` : `SFTP (${origin} | Desconectado)`;
  }

  public toggleLocalSource(): void {
    if (this.isNativeLinux) {
      this.status = "Modo ISO Nativo ja opera diretamente no disco do sistema.";
      return;
    }
    this.localSource = this.localSource === "host" ? "vfs" : "host";
    this.localSel = 0;
    this.localScroll = 0;
    this.loadLocal();
    this.status =
      this.localSource === "host"
        ? `Origem local: PC Real (${this.hostDir})`
        : `Origem local: VFS PocketOS (${this.vfsDir})`;
    this.actions.requestRender();
  }

  private listWindowsDrives(): PaneEntry[] {
    const drives: PaneEntry[] = [];
    for (let code = 65; code <= 90; code++) {
      const root = `${String.fromCharCode(code)}:\\`;
      try {
        if (fs.existsSync(root)) {
          drives.push({ name: root, type: "dir", size: 0, fullPath: root });
        }
      } catch {
        // Skip inaccessible drive
      }
    }
    return drives;
  }

  private loadLocal(): void {
    try {
      if (this.localSource === "host") {
        if (process.platform === "win32" && this.hostDir === "__DRIVES__") {
          this.localEntries = this.listWindowsDrives();
        } else {
          const names = fs.readdirSync(this.hostDir, { withFileTypes: true });
          this.localEntries = names
            .map((d) => {
              const full = path.join(this.hostDir, d.name);
              let size = 0;
              try {
                if (!d.isDirectory()) size = fs.statSync(full).size;
              } catch {
                // Ignore unreadable stat
              }
              return {
                name: d.name,
                type: (d.isDirectory() ? "dir" : "file") as "dir" | "file",
                size,
                fullPath: full,
              };
            })
            .sort((a, b) => (a.type !== b.type ? (a.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name)));
        }
      } else {
        this.localEntries = this.kernel.vfs.listDir(this.vfsDir).map((n) => ({
          name: n.name,
          type: n.type,
          size: n.type === "file" ? (n.content?.length ?? 0) : 0,
          fullPath: this.vfsDir === "/" ? `/${n.name}` : `${this.vfsDir}/${n.name}`,
        }));
      }
    } catch (err) {
      this.localEntries = [];
      this.status = `Erro ao ler pasta local: ${(err as Error).message}`;
    }
    this.localSel = Math.min(this.localSel, Math.max(0, this.localEntries.length - 1));
    this.localScroll = Math.min(this.localScroll, this.localSel);
  }

  private async loadRemote(): Promise<void> {
    const ssh = this.actions.getSshSession();
    if (!ssh || !ssh.isConnected) {
      this.remoteEntries = [];
      return;
    }
    if (this.remoteDir === "/") {
      this.remoteDir = ssh.info.homeDir || "/";
    }
    try {
      const list = await ssh.listDir(this.remoteDir);
      this.remoteEntries = list.map((e) => ({
        name: e.name,
        type: e.type,
        size: e.size,
        fullPath: e.fullPath,
      }));
    } catch (err) {
      this.status = `SFTP erro: ${(err as Error).message}`;
    }
    this.remoteSel = Math.min(this.remoteSel, Math.max(0, this.remoteEntries.length - 1));
  }

  public async refreshAll(): Promise<void> {
    this.loadLocal();
    await this.loadRemote();
    this.actions.requestRender();
  }

  private async uploadSelected(): Promise<void> {
    const ssh = this.actions.getSshSession();
    if (!ssh) {
      this.status = "Conecte via SSH/SFTP primeiro (clique em [Conectar]).";
      this.actions.openSshConnector();
      return;
    }
    const item = this.localEntries[this.localSel];
    if (!item || item.type !== "file") {
      this.status = "Selecione um arquivo no painel Local para enviar.";
      return;
    }
    this.busy = true;
    const remoteDest = this.remoteDir === "/" ? `/${item.name}` : `${this.remoteDir.replace(/\/+$/, "")}/${item.name}`;
    this.status = `Enviando ${item.name} -> ${remoteDest}...`;
    this.actions.requestRender();

    try {
      if (this.localSource === "host") {
        await ssh.sftpUploadFromHost(item.fullPath, remoteDest);
      } else {
        const content = this.kernel.vfs.readFile(item.fullPath);
        await ssh.writeFile(remoteDest, content);
      }
      this.status = `Upload concluido: ${item.name} -> ${remoteDest}`;
      await this.loadRemote();
    } catch (err) {
      this.status = `Erro no Upload: ${(err as Error).message}`;
    } finally {
      this.busy = false;
      this.actions.requestRender();
    }
  }

  private async downloadSelected(): Promise<void> {
    const ssh = this.actions.getSshSession();
    if (!ssh) {
      this.status = "Conecte via SSH/SFTP primeiro (clique em [Conectar]).";
      this.actions.openSshConnector();
      return;
    }
    const item = this.remoteEntries[this.remoteSel];
    if (!item || item.type !== "file") {
      this.status = "Selecione um arquivo no painel Remoto para baixar.";
      return;
    }
    if (this.localSource === "host" && this.hostDir === "__DRIVES__") {
      this.status = "Abra um disco/pasta no painel PC Real antes de baixar.";
      return;
    }
    this.busy = true;
    this.status = `Baixando ${item.name} via SFTP...`;
    this.actions.requestRender();

    try {
      if (this.localSource === "host") {
        const localDest = path.join(this.hostDir, item.name);
        await ssh.sftpDownloadToHost(item.fullPath, localDest);
        this.status = `Download concluido: ${localDest}`;
      } else {
        const content = await ssh.readFile(item.fullPath);
        const vfsDest = this.vfsDir === "/" ? `/${item.name}` : `${this.vfsDir}/${item.name}`;
        this.kernel.vfs.writeFile(vfsDest, content, this.kernel.config.username);
        this.status = `Download concluido: VFS:${vfsDest}`;
        this.actions.refreshDesktopIcons();
      }
      this.loadLocal();
    } catch (err) {
      this.status = `Erro no Download: ${(err as Error).message}`;
    } finally {
      this.busy = false;
      this.actions.requestRender();
    }
  }

  private goUp(pane: "local" | "remote"): void {
    if (pane === "local") {
      if (this.localSource === "host") {
        if (process.platform === "win32" && this.hostDir === "__DRIVES__") return;
        const parent = path.dirname(this.hostDir);
        if (process.platform === "win32" && parent === this.hostDir) {
          this.hostDir = "__DRIVES__";
        } else {
          this.hostDir = parent;
        }
      } else {
        this.vfsDir = normalizeVfsPath(`${this.vfsDir}/..`);
      }
      this.localSel = 0;
      this.localScroll = 0;
      this.loadLocal();
    } else {
      this.remoteDir = normalizeVfsPath(`${this.remoteDir}/..`);
      this.remoteSel = 0;
      this.remoteScroll = 0;
      void this.loadRemote().then(() => this.actions.requestRender());
    }
  }

  private activateSelected(pane: "local" | "remote"): void {
    if (pane === "local") {
      const item = this.localEntries[this.localSel];
      if (!item) return;
      if (item.type === "dir") {
        this.currentLocalDir = item.fullPath;
        this.localSel = 0;
        this.localScroll = 0;
        this.loadLocal();
      } else {
        void this.uploadSelected();
      }
    } else {
      const item = this.remoteEntries[this.remoteSel];
      if (!item) return;
      if (item.type === "dir") {
        this.remoteDir = item.fullPath;
        this.remoteSel = 0;
        this.remoteScroll = 0;
        void this.loadRemote().then(() => this.actions.requestRender());
      } else {
        void this.downloadSelected();
      }
    }
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });
    const ssh = this.actions.getSshSession();

    // Row 0: Toolbar
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, rect.y, "[Conectar]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 12, rect.y, "[Upload >>]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 24, rect.y, "[<< Download]", { fg: theme.warning, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 38, rect.y, "[Atualizar]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 50, rect.y, "[^ Subir]", { fg: theme.windowFg, bg: theme.surfaceBg, bold: true });
    if (!this.isNativeLinux) {
      const modeBtn = this.localSource === "host" ? "[PC Real]" : "[  VFS  ]";
      buf.drawText(rect.x + 60, rect.y, modeBtn, {
        fg: this.localSource === "host" ? theme.success : theme.warning,
        bg: theme.surfaceBg,
        bold: true,
      });
    }

    const halfW = Math.floor(rect.w / 2);
    const bodyH = Math.max(1, rect.h - 3);

    // Clamp scroll windows to keep selection visible
    if (this.localSel < this.localScroll) this.localScroll = this.localSel;
    if (this.localSel >= this.localScroll + bodyH) this.localScroll = this.localSel - bodyH + 1;
    if (this.remoteSel < this.remoteScroll) this.remoteScroll = this.remoteSel;
    if (this.remoteSel >= this.remoteScroll + bodyH) this.remoteScroll = this.remoteSel - bodyH + 1;

    // Row 1: Pane headers
    const localLabel =
      this.localSource === "host"
        ? `PC REAL: ${this.hostDir === "__DRIVES__" ? "Discos (Windows)" : this.hostDir}`
        : `VFS: ${this.vfsDir}`;
    buf.drawText(
      rect.x + 1,
      rect.y + 1,
      localLabel,
      { fg: this.activePane === "local" ? theme.accent : theme.mutedFg, bg: theme.windowBg, bold: this.activePane === "local" },
      halfW - 2,
    );
    buf.drawText(
      rect.x + halfW + 1,
      rect.y + 1,
      ssh ? `SFTP: ${this.remoteDir}` : "SFTP: (nao conectado)",
      { fg: this.activePane === "remote" ? theme.success : theme.mutedFg, bg: theme.windowBg, bold: this.activePane === "remote" },
      rect.w - halfW - 2,
    );

    // Vertical divider
    for (let r = 0; r < bodyH + 1; r++) {
      buf.setCell(rect.x + halfW, rect.y + 1 + r, "|", { fg: theme.windowBorderInactive, bg: theme.windowBg });
    }

    // Local pane list
    for (let r = 0; r < bodyH; r++) {
      const idx = this.localScroll + r;
      const item = this.localEntries[idx];
      if (!item) break;
      const sel = this.activePane === "local" && idx === this.localSel;
      const bg = sel ? theme.selectionBg : theme.windowBg;
      const fg = sel ? theme.selectionFg : item.type === "dir" ? theme.accent : theme.windowFg;
      buf.fillRect({ x: rect.x, y: rect.y + 2 + r, w: halfW, h: 1 }, { fg, bg });
      buf.drawText(rect.x + 1, rect.y + 2 + r, `${item.type === "dir" ? "[D] " : "    "}${item.name}`, { fg, bg, bold: sel }, halfW - 2);
    }

    // Remote pane list
    if (!ssh) {
      buf.drawText(rect.x + halfW + 2, rect.y + 3, "Clique em [Conectar] para", { fg: theme.mutedFg, bg: theme.windowBg }, rect.w - halfW - 3);
      buf.drawText(rect.x + halfW + 2, rect.y + 4, "abrir sessao SSH/SFTP.", { fg: theme.mutedFg, bg: theme.windowBg }, rect.w - halfW - 3);
    } else {
      for (let r = 0; r < bodyH; r++) {
        const idx = this.remoteScroll + r;
        const item = this.remoteEntries[idx];
        if (!item) break;
        const sel = this.activePane === "remote" && idx === this.remoteSel;
        const bg = sel ? theme.selectionBg : theme.windowBg;
        const fg = sel ? theme.selectionFg : item.type === "dir" ? theme.success : theme.windowFg;
        buf.fillRect({ x: rect.x + halfW + 1, y: rect.y + 2 + r, w: rect.w - halfW - 1, h: 1 }, { fg, bg });
        buf.drawText(rect.x + halfW + 2, rect.y + 2 + r, `${item.type === "dir" ? "[D] " : "    "}${item.name}`, { fg, bg, bold: sel }, rect.w - halfW - 3);
      }
    }

    // Footer status
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    buf.drawText(
      rect.x + 1,
      footY,
      this.busy ? `Transferindo... ${this.status}` : this.status,
      { fg: this.busy ? theme.warning : theme.mutedFg, bg: theme.surfaceBg },
      rect.w - 2,
    );
  }

  public onKey(ev: KeyEvent): void {
    if (ev.name === "tab") {
      this.activePane = this.activePane === "local" ? "remote" : "local";
      return;
    }
    if (!ev.ctrl && !ev.alt && (ev.char === "h" || ev.char === "H")) {
      this.toggleLocalSource();
      return;
    }
    if (ev.name === "backspace") {
      this.goUp(this.activePane);
      return;
    }
    if (ev.name === "enter") {
      this.activateSelected(this.activePane);
      return;
    }
    const maxLen = this.activePane === "local" ? this.localEntries.length : this.remoteEntries.length;
    if (ev.name === "up") {
      if (this.activePane === "local") this.localSel = Math.max(0, this.localSel - 1);
      else this.remoteSel = Math.max(0, this.remoteSel - 1);
    } else if (ev.name === "down") {
      if (this.activePane === "local") this.localSel = Math.min(Math.max(0, maxLen - 1), this.localSel + 1);
      else this.remoteSel = Math.min(Math.max(0, maxLen - 1), this.remoteSel + 1);
    }
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    const halfW = Math.floor(rect.w / 2);

    if (ev.action === "scroll") {
      const delta = (ev.scrollDelta ?? 0) < 0 ? -3 : 3;
      if (localX < halfW) {
        this.localSel = Math.max(0, Math.min(Math.max(0, this.localEntries.length - 1), this.localSel + delta));
      } else {
        this.remoteSel = Math.max(0, Math.min(Math.max(0, this.remoteEntries.length - 1), this.remoteSel + delta));
      }
      return;
    }

    if (ev.action === "down" && ev.button === "left") {
      if (localY === 0) {
        if (localX >= 1 && localX <= 10) this.actions.openSshConnector();
        else if (localX >= 12 && localX <= 22) void this.uploadSelected();
        else if (localX >= 24 && localX <= 36) void this.downloadSelected();
        else if (localX >= 38 && localX <= 48) void this.refreshAll();
        else if (localX >= 50 && localX <= 58) this.goUp(this.activePane);
        else if (!this.isNativeLinux && localX >= 60 && localX <= 69) this.toggleLocalSource();
        return;
      }

      if (localY >= 2 && localY < rect.h - 1) {
        if (localX < halfW) {
          this.activePane = "local";
          const idx = this.localScroll + (localY - 2);
          if (idx < this.localEntries.length) this.localSel = idx;
        } else if (localX > halfW) {
          this.activePane = "remote";
          const idx = this.remoteScroll + (localY - 2);
          if (idx < this.remoteEntries.length) this.remoteSel = idx;
        }
      }
      return;
    }

    if (ev.action === "doubleclick" && localY >= 2 && localY < rect.h - 1) {
      if (localX < halfW) {
        const idx = this.localScroll + (localY - 2);
        if (idx < this.localEntries.length) {
          this.activePane = "local";
          this.localSel = idx;
          this.activateSelected("local");
        }
      } else if (localX > halfW) {
        const idx = this.remoteScroll + (localY - 2);
        if (idx < this.remoteEntries.length) {
          this.activePane = "remote";
          this.remoteSel = idx;
          this.activateSelected("remote");
        }
      }
    }
  }
}
