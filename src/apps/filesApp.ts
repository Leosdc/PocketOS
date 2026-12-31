import { PocketKernel } from "../kernel/kernel.js";
import { normalizeVfsPath } from "../kernel/vfs.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

interface FileItem {
  name: string;
  type: "dir" | "file";
  size: number;
  fullPath: string;
}

export class FilesApp implements WindowApp {
  public readonly appType = "files";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;
  private currentDir: string;
  private entries: FileItem[] = [];
  private loading = false;
  private selectedIdx = 0;
  private scrollOffset = 0;
  private statusMsg = "Ctrl+C Copiar | Ctrl+X Recortar | Ctrl+V Colar | F2 Renomear";
  private promptMode: "dir" | "file" | "rename" | null = null;
  private promptValue = "";
  private renameTargetPath = "";

  constructor(kernel: PocketKernel, actions: DesktopActions, startDir?: string) {
    this.kernel = kernel;
    this.actions = actions;
    const ssh = actions.getSshSession();
    if (ssh) {
      this.currentDir = startDir ? normalizeVfsPath(startDir) : ssh.info.homeDir;
    } else {
      this.currentDir = startDir && kernel.vfs.exists(startDir) ? normalizeVfsPath(startDir) : kernel.homeDir;
    }
    void this.reload();
  }

  public getTitle(): string {
    const ssh = this.actions.getSshSession();
    return ssh ? `[SSH] Arquivos - ${this.currentDir}` : `Arquivos - ${this.currentDir}`;
  }

  public async reload(): Promise<void> {
    const ssh = this.actions.getSshSession();
    if (ssh && ssh.isConnected) {
      this.loading = true;
      this.actions.requestRender();
      try {
        const list = await ssh.listDir(this.currentDir);
        this.entries = list.map((e) => ({
          name: e.name,
          type: e.type,
          size: e.size,
          fullPath: e.fullPath,
        }));
      } catch (err) {
        this.statusMsg = `SFTP erro: ${(err as Error).message}`;
      } finally {
        this.loading = false;
        this.actions.requestRender();
      }
      return;
    }

    try {
      const local = this.kernel.vfs.listDir(this.currentDir);
      this.entries = local.map((n) => ({
        name: n.name,
        type: n.type,
        size: n.type === "file" ? (n.content?.length ?? 0) : Object.keys(n.children ?? {}).length,
        fullPath: this.currentDir === "/" ? `/${n.name}` : `${this.currentDir}/${n.name}`,
      }));
    } catch {
      this.currentDir = "/";
      this.entries = [];
    }
  }

  private getSelected(): FileItem | undefined {
    return this.entries[this.selectedIdx];
  }

  private copyOrCut(mode: "copy" | "cut"): void {
    const item = this.getSelected();
    if (!item) return;
    const isRemote = Boolean(this.actions.getSshSession());
    this.actions.setFileClipboard({ mode, path: item.fullPath, name: item.name, isRemote });
    this.statusMsg = `${mode === "copy" ? "Copiado" : "Recortado"}: ${item.name} (Ctrl+V para colar)`;
  }

  private async paste(): Promise<void> {
    const clip = this.actions.getFileClipboard();
    if (!clip) {
      this.statusMsg = "Area de transferencia vazia (use Ctrl+C ou Ctrl+X).";
      return;
    }

    const ssh = this.actions.getSshSession();
    const isRemote = Boolean(ssh);
    if (clip.isRemote !== isRemote) {
      this.statusMsg = "Clipboard e de outro contexto (local vs SSH).";
      return;
    }

    const dest = this.currentDir === "/" ? `/${clip.name}` : `${this.currentDir}/${clip.name}`;
    try {
      if (ssh) {
        this.statusMsg = `${clip.mode === "copy" ? "Copiando" : "Movendo"} ${clip.name} no servidor...`;
        this.actions.requestRender();
        if (clip.mode === "copy") {
          await ssh.copy(clip.path, this.currentDir);
        } else {
          await ssh.move(clip.path, this.currentDir);
          this.actions.setFileClipboard(null);
        }
      } else {
        if (clip.mode === "copy") {
          this.kernel.vfs.copy(clip.path, dest, this.kernel.config.username);
        } else {
          this.kernel.vfs.move(clip.path, dest, this.kernel.config.username);
          this.actions.setFileClipboard(null);
        }
      }
      this.statusMsg = `Colado: ${clip.name}`;
      await this.reload();
      this.actions.refreshDesktopIcons();
    } catch (err) {
      this.statusMsg = `Erro ao colar: ${(err as Error).message}`;
    }
    this.actions.requestRender();
  }

  private startRename(): void {
    const item = this.getSelected();
    if (!item) return;
    this.promptMode = "rename";
    this.promptValue = item.name;
    this.renameTargetPath = item.fullPath;
  }

  private async commitPrompt(): Promise<void> {
    const clean = this.promptValue.trim().replace(/\//g, "");
    const mode = this.promptMode;
    this.promptMode = null;
    this.promptValue = "";
    if (!clean || !mode) return;

    const dest = this.currentDir === "/" ? `/${clean}` : `${this.currentDir}/${clean}`;
    const ssh = this.actions.getSshSession();
    try {
      if (mode === "dir") {
        if (ssh) await ssh.mkdir(dest);
        else this.kernel.vfs.mkdir(dest, false, this.kernel.config.username);
        this.statusMsg = `Pasta criada: ${clean}`;
      } else if (mode === "file") {
        if (ssh) await ssh.writeFile(dest, "");
        else this.kernel.vfs.writeFile(dest, "", this.kernel.config.username);
        this.statusMsg = `Arquivo criado: ${clean}`;
      } else if (mode === "rename" && this.renameTargetPath) {
        if (ssh) await ssh.move(this.renameTargetPath, dest);
        else this.kernel.vfs.move(this.renameTargetPath, dest, this.kernel.config.username);
        this.statusMsg = `Renomeado para: ${clean}`;
      }
      await this.reload();
      this.actions.refreshDesktopIcons();
    } catch (err) {
      this.statusMsg = (err as Error).message;
    }
    this.actions.requestRender();
  }

  private async deleteSelected(): Promise<void> {
    const item = this.getSelected();
    if (!item) return;
    const ssh = this.actions.getSshSession();
    try {
      if (ssh) await ssh.remove(item.fullPath);
      else this.kernel.vfs.remove(item.fullPath, true);
      this.statusMsg = `Removido: ${item.name}`;
      await this.reload();
      this.actions.refreshDesktopIcons();
    } catch (err) {
      this.statusMsg = (err as Error).message;
    }
    this.actions.requestRender();
  }

  private openSelected(): void {
    const item = this.getSelected();
    if (!item) return;
    if (item.type === "dir") {
      this.currentDir = item.fullPath;
      this.selectedIdx = 0;
      this.scrollOffset = 0;
      this.statusMsg = `Pasta aberta: ${item.fullPath}`;
      void this.reload();
    } else {
      this.actions.openEditor(item.fullPath);
      this.statusMsg = `Abrindo ${item.name} no Editor`;
    }
  }

  private goUp(): void {
    if (this.currentDir === "/") return;
    this.currentDir = normalizeVfsPath(`${this.currentDir}/..`);
    this.selectedIdx = 0;
    this.scrollOffset = 0;
    void this.reload();
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });

    // Toolbar row (localY = 0)
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, rect.y, "[^]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 5, rect.y, "[+Dir]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 12, rect.y, "[+Arq]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 19, rect.y, "[Cop]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 25, rect.y, "[Rec]", { fg: theme.warning, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 31, rect.y, "[Col]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 37, rect.y, "[Ren]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 43, rect.y, "[Del]", { fg: theme.danger, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 49, rect.y, "[Term]", { fg: theme.warning, bg: theme.surfaceBg, bold: true });

    // Path bar (localY = 1)
    const clip = this.actions.getFileClipboard();
    const clipBadge = clip ? ` | Clip(${clip.mode === "copy" ? "C" : "X"}): ${clip.name}` : "";
    buf.drawText(
      rect.x + 1,
      rect.y + 1,
      `${this.loading ? "Carregando... " : ""}${this.currentDir}${clipBadge}`,
      { fg: theme.mutedFg, bg: theme.windowBg },
      rect.w - 2,
    );

    if (this.selectedIdx >= this.entries.length) {
      this.selectedIdx = Math.max(0, this.entries.length - 1);
    }

    const listY = rect.y + 2;
    const listH = Math.max(1, rect.h - 3);
    if (this.selectedIdx < this.scrollOffset) this.scrollOffset = this.selectedIdx;
    if (this.selectedIdx >= this.scrollOffset + listH) this.scrollOffset = this.selectedIdx - listH + 1;

    if (this.entries.length === 0) {
      buf.drawText(rect.x + 2, listY + 1, this.loading ? "(carregando via SFTP...)" : "(pasta vazia)", {
        fg: theme.mutedFg,
        bg: theme.windowBg,
      });
    } else {
      for (let row = 0; row < listH; row++) {
        const idx = this.scrollOffset + row;
        const item = this.entries[idx];
        if (!item) break;
        const selected = idx === this.selectedIdx;
        const bg = selected ? theme.selectionBg : theme.windowBg;
        const fg = selected ? theme.selectionFg : item.type === "dir" ? theme.accent : theme.windowFg;
        buf.fillRect({ x: rect.x, y: listY + row, w: rect.w, h: 1 }, { fg, bg });

        const icon = item.type === "dir" ? "> [DIR] " : "  [ARQ] ";
        const meta = item.type === "dir" ? "DIR" : `${item.size} B`;
        buf.drawText(rect.x + 1, listY + row, `${icon}${item.name}`, { fg, bg, bold: item.type === "dir" || selected }, rect.w - 12);
        buf.drawText(rect.x + rect.w - 10, listY + row, meta.padStart(9), { fg: theme.mutedFg, bg }, 9);
      }
    }

    // Footer / prompt
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    if (this.promptMode) {
      const label =
        this.promptMode === "dir" ? "Nova pasta: " : this.promptMode === "file" ? "Novo arquivo: " : "Renomear: ";
      buf.drawText(
        rect.x + 1,
        footY,
        `${label}${this.promptValue}_ (Enter=OK, Esc=Cancelar)`,
        { fg: theme.success, bg: theme.surfaceBg, bold: true },
        rect.w - 2,
      );
    } else {
      buf.drawText(rect.x + 1, footY, this.statusMsg, { fg: theme.mutedFg, bg: theme.surfaceBg }, rect.w - 2);
    }
  }

  public onKey(ev: KeyEvent): void {
    if (this.promptMode) {
      if (ev.name === "escape") {
        this.promptMode = null;
        this.promptValue = "";
        return;
      }
      if (ev.name === "enter") {
        void this.commitPrompt();
        return;
      }
      if (ev.name === "backspace") this.promptValue = this.promptValue.slice(0, -1);
      else if (ev.char && !ev.ctrl && !ev.alt) this.promptValue += ev.char;
      return;
    }

    if (ev.ctrl && ev.name === "c") {
      this.copyOrCut("copy");
      return;
    }
    if (ev.ctrl && ev.name === "x") {
      this.copyOrCut("cut");
      return;
    }
    if (ev.ctrl && ev.name === "v") {
      void this.paste();
      return;
    }
    if (ev.name === "f2") {
      this.startRename();
      return;
    }

    if (ev.name === "up") this.selectedIdx = Math.max(0, this.selectedIdx - 1);
    else if (ev.name === "down") this.selectedIdx = Math.min(Math.max(0, this.entries.length - 1), this.selectedIdx + 1);
    else if (ev.name === "enter") this.openSelected();
    else if (ev.name === "backspace") this.goUp();
    else if (ev.name === "delete") void this.deleteSelected();
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action === "scroll") {
      const delta = (ev.scrollDelta ?? 0) > 0 ? 1 : -1;
      this.selectedIdx = Math.max(0, Math.min(Math.max(0, this.entries.length - 1), this.selectedIdx + delta));
      return;
    }

    if (ev.action === "down" && ev.button === "left") {
      if (localY === 0) {
        if (localX >= 1 && localX <= 3) this.goUp();
        else if (localX >= 5 && localX <= 10) {
          this.promptMode = "dir";
          this.promptValue = "";
        } else if (localX >= 12 && localX <= 17) {
          this.promptMode = "file";
          this.promptValue = "";
        } else if (localX >= 19 && localX <= 23) this.copyOrCut("copy");
        else if (localX >= 25 && localX <= 29) this.copyOrCut("cut");
        else if (localX >= 31 && localX <= 35) void this.paste();
        else if (localX >= 37 && localX <= 41) this.startRename();
        else if (localX >= 43 && localX <= 47) void this.deleteSelected();
        else if (localX >= 49 && localX <= 54) this.actions.openTerminal(this.currentDir);
        return;
      }

      if (localY >= 2 && localY < rect.h - 1) {
        const idx = this.scrollOffset + (localY - 2);
        if (idx >= 0 && idx < this.entries.length) this.selectedIdx = idx;
      }
      return;
    }

    if (ev.action === "doubleclick" && localY >= 2 && localY < rect.h - 1) {
      const idx = this.scrollOffset + (localY - 2);
      if (idx >= 0 && idx < this.entries.length) {
        this.selectedIdx = idx;
        this.openSelected();
      }
    }
  }
}
