import { BrowserApp } from "../apps/browserApp.js";
import { EditorApp } from "../apps/editorApp.js";
import { FilesApp } from "../apps/filesApp.js";
import { SettingsApp } from "../apps/settingsApp.js";
import { SftpManagerApp } from "../apps/sftpApp.js";
import { SshConnectorApp } from "../apps/sshApp.js";
import { StoreApp } from "../apps/storeApp.js";
import { SystemMonitorApp } from "../apps/sysmonApp.js";
import { TerminalApp } from "../apps/terminalApp.js";
import { t } from "../i18n/i18n.js";
import { PocketKernel } from "../kernel/kernel.js";
import { SshSession } from "../ssh/sshSession.js";
import { getTheme, ThemeId, ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { InputEvent, KeyEvent, MouseEvent } from "../tui/input.js";
import { TerminalScreen } from "../tui/screen.js";
import { DesktopActions, DesktopIcon, FileClipboardItem, WindowApp, WindowInstance } from "./types.js";

export type SessionExitReason = "shutdown" | "reboot";

interface StartMenuItem {
  label: string;
  action: () => void;
}

type ResizeEdge = "e" | "s" | "se" | "w";

interface ResizeDragState {
  winId: number;
  edge: ResizeEdge;
  startMouseX: number;
  startMouseY: number;
  startRect: Rect;
}

const MIN_WIN_W = 34;
const MIN_WIN_H = 10;

export class WindowManager {
  private readonly screen: TerminalScreen;
  private readonly kernel: PocketKernel;
  private theme: ThemePalette;
  private windows: WindowInstance[] = [];
  private focusedId: number | null = null;
  private nextWinId = 1;
  private icons: DesktopIcon[] = [];
  private selectedIconId: string | null = null;
  private sshSession: SshSession | null = null;
  private fileClipboard: FileClipboardItem | null = null;

  private mouseX = 10;
  private mouseY = 5;
  private startMenuOpen = false;
  private toastText = "Atalhos: Ctrl+Alt+T ou Alt+T = Terminal | Duplo clique nos icones";
  private toastUntil = Date.now() + 8000;

  private dragWindow: { winId: number; offsetX: number; offsetY: number } | null = null;
  private resizeWindow: ResizeDragState | null = null;
  private dragIcon: { iconId: string; offsetX: number; offsetY: number } | null = null;

  private resolveExit: ((reason: SessionExitReason) => void) | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  private renderScheduled = false;
  private unsubEvent: (() => void) | null = null;
  private unsubResize: (() => void) | null = null;

  public readonly actions: DesktopActions;

  constructor(screen: TerminalScreen, kernel: PocketKernel) {
    this.screen = screen;
    this.kernel = kernel;
    this.theme = getTheme(kernel.config.themeId);
    this.mouseX = Math.floor(screen.width / 2);
    this.mouseY = Math.floor(screen.height / 2);

    this.actions = {
      openTerminal: (cwd) => this.openTerminal(cwd),
      openFiles: (dirPath) => this.openFiles(dirPath),
      openEditor: (filePath) => this.openEditor(filePath),
      openBrowser: (url) => this.openBrowser(url),
      openStore: () => this.openStore(),
      openSftpManager: () => this.openSftpManager(),
      openSshConnector: (prefill) => this.openSshConnector(prefill),
      openSysMon: () => this.openSysMon(),
      openSettings: () => this.openSettings(),
      setTheme: (themeId) => this.setTheme(themeId),
      rebootToBios: () => this.finish("reboot"),
      shutdown: () => this.finish("shutdown"),
      closeWindow: (id) => this.closeWindow(id),
      refreshDesktopIcons: () => this.rebuildIcons(),
      requestRender: () => this.scheduleRender(),
      getSshSession: () => (this.sshSession && this.sshSession.isConnected ? this.sshSession : null),
      setSshSession: (session) => this.applySshSession(session),
      runRemotePty: (command) => this.runRemotePty(command),
      getFileClipboard: () => this.fileClipboard,
      setFileClipboard: (item) => {
        this.fileClipboard = item;
      },
    };

    this.rebuildIcons();
  }

  public run(): Promise<SessionExitReason> {
    return new Promise<SessionExitReason>((resolve) => {
      this.resolveExit = resolve;
      this.unsubEvent = this.screen.onEvent((ev) => this.handleEvent(ev));
      this.unsubResize = this.screen.onResize(() => this.render());

      // Open welcome Terminal on boot so user can immediately interact
      this.openTerminal();

      this.tickTimer = setInterval(() => {
        this.kernel.tick();
        for (const w of this.windows) w.app.onTick?.();
        this.render();
      }, 900);

      this.render();
    });
  }

  private finish(reason: SessionExitReason): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.renderTimer) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.sshSession?.disconnect();
    this.sshSession = null;
    for (const w of this.windows) w.app.onClose?.();
    this.unsubEvent?.();
    this.unsubResize?.();
    this.resolveExit?.(reason);
    this.resolveExit = null;
  }

  private scheduleRender(): void {
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    this.renderTimer = setTimeout(() => {
      this.renderScheduled = false;
      this.renderTimer = null;
      this.render();
    }, 16);
  }

  private showToast(msg: string): void {
    this.toastText = msg;
    this.toastUntil = Date.now() + 4500;
  }

  private setTheme(themeId: ThemeId): void {
    this.kernel.config.themeId = themeId;
    this.theme = getTheme(themeId);
    this.render();
  }

  private async runRemotePty(command: string): Promise<number> {
    const ssh = this.actions.getSshSession();
    if (!ssh) throw new Error("Nenhuma sessao SSH ativa.");

    // Pause PocketOS compositor and hand full native terminal to SSH PTY
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.renderTimer) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
      this.renderScheduled = false;
    }
    this.screen.stop();

    let exitCode = 0;
    try {
      exitCode = await ssh.runInteractivePty(command);
    } finally {
      this.screen.start();
      this.screen.buffer.invalidate();
      this.tickTimer = setInterval(() => {
        this.kernel.tick();
        for (const w of this.windows) w.app.onTick?.();
        this.render();
      }, 900);
      this.render();
    }
    return exitCode;
  }

  private applySshSession(session: SshSession | null): void {
    if (this.sshSession && this.sshSession !== session) {
      this.sshSession.disconnect();
    }
    this.sshSession = session;
    this.fileClipboard = null;
    if (session) {
      this.showToast(`SSH Conectado: ${session.label} — Desktop agora e remoto!`);
    } else {
      this.showToast("SSH Desconectado — Voltando ao Desktop Local");
    }
    this.rebuildIcons();
    this.scheduleRender();
  }

  private rebuildIcons(): void {
    const prevPos = new Map(this.icons.map((ic) => [ic.id, { x: ic.x, y: ic.y }]));
    const tr = t(this.kernel.config.locale);
    const next: DesktopIcon[] = [
      { id: "app:ssh", label: tr.iconSsh, glyph: "[SSH ]", kind: "app", target: "ssh", x: 3, y: 2 },
      { id: "app:sftp", label: tr.iconSftp, glyph: "[SFTP]", kind: "app", target: "sftp", x: 3, y: 6 },
      { id: "app:files", label: tr.iconFiles, glyph: "[DIR ]", kind: "app", target: "files", x: 3, y: 10 },
      { id: "app:terminal", label: tr.iconTerminal, glyph: "[ >_ ]", kind: "app", target: "terminal", x: 3, y: 14 },
      { id: "app:browser", label: tr.iconBrowser, glyph: "[WEB ]", kind: "app", target: "browser", x: 3, y: 18 },
      { id: "app:store", label: tr.iconStore, glyph: "[PKG ]", kind: "app", target: "store", x: 3, y: 22 },
      { id: "app:sysmon", label: tr.iconSysMon, glyph: "[CPU ]", kind: "app", target: "sysmon", x: 18, y: 2 },
      { id: "app:settings", label: tr.iconSettings, glyph: "[CFG ]", kind: "app", target: "settings", x: 18, y: 6 },
    ];

    if (this.sshSession && this.sshSession.isConnected) {
      const active = this.sshSession;
      this.icons = next;
      void active
        .listDir(active.info.homeDir)
        .then((remoteEntries) => {
          if (this.sshSession !== active) return;
          const populated = [...next];
          remoteEntries.slice(0, 10).forEach((entry, idx) => {
            const col = idx < 4 ? 18 : 33;
            const row = idx < 4 ? idx + 2 : idx - 4;
            populated.push({
              id: `ssh:${entry.fullPath}`,
              label: entry.name.slice(0, 12),
              glyph: entry.type === "dir" ? "[DIR ]" : "[ARQ ]",
              kind: entry.type,
              target: entry.fullPath,
              x: col,
              y: 2 + row * 4,
            });
          });
          this.icons = populated;
          this.scheduleRender();
        })
        .catch(() => undefined);
      return;
    }

    const desktopDir = `${this.kernel.homeDir}/Desktop`;
    let row = 2; // Start below SysMon (row 0) and Config (row 1) in column x=18
    try {
      const entries = this.kernel.vfs.listDir(desktopDir);
      for (const entry of entries) {
        const id = `vfs:${desktopDir}/${entry.name}`;
        next.push({
          id,
          label: entry.name.slice(0, 12),
          glyph: entry.type === "dir" ? "[DIR ]" : "[TXT ]",
          kind: entry.type,
          target: `${desktopDir}/${entry.name}`,
          x: 18,
          y: 2 + row * 4,
        });
        row++;
      }
    } catch {
      // Desktop directory missing; keep app shortcuts
    }

    // Add quick folders from Home
    for (const folder of ["Documents", "Projects"]) {
      const full = `${this.kernel.homeDir}/${folder}`;
      if (this.kernel.vfs.exists(full)) {
        next.push({
          id: `vfs:${full}`,
          label: folder,
          glyph: "[DIR ]",
          kind: "dir",
          target: full,
          x: 18,
          y: 2 + row * 4,
        });
        row++;
      }
    }

    for (const ic of next) {
      const saved = prevPos.get(ic.id);
      if (saved) {
        ic.x = saved.x;
        ic.y = saved.y;
      }
    }
    this.icons = next;
  }

  private spawnWindow(app: WindowApp, procName: string, ramMB: number, w: number, h: number): WindowInstance | null {
    try {
      const proc = this.kernel.spawnProcess(procName, `/usr/bin/${procName}`, this.kernel.config.username, ramMB);
      const id = this.nextWinId++;
      const offset = ((this.windows.length % 5) * 3);
      const clampedW = Math.min(w, Math.max(30, this.screen.width - 4));
      const clampedH = Math.min(h, Math.max(10, this.screen.height - 4));
      const x = Math.max(2, Math.min(this.screen.width - clampedW - 1, 24 + offset));
      const y = Math.max(1, Math.min(this.screen.height - clampedH - 2, 2 + offset));

      const win: WindowInstance = {
        id,
        pid: proc.pid,
        x,
        y,
        w: clampedW,
        h: clampedH,
        minimized: false,
        maximized: false,
        app,
      };
      this.windows.push(win);
      this.focusWindow(win.id);
      return win;
    } catch (err) {
      this.showToast((err as Error).message);
      return null;
    }
  }

  private openTerminal(cwd?: string): void {
    let assignedId = -1;
    const app = new TerminalApp(this.kernel, this.actions, () => assignedId, cwd);
    const win = this.spawnWindow(app, "bash", 24, 72, 20);
    if (win) assignedId = win.id;
  }

  private openFiles(dirPath?: string): void {
    const app = new FilesApp(this.kernel, this.actions, dirPath);
    this.spawnWindow(app, "pocket-files", 18, 58, 18);
  }

  private openEditor(filePath: string): void {
    const app = new EditorApp(this.kernel, this.actions, filePath);
    this.spawnWindow(app, "nano", 16, 70, 22);
  }

  private openBrowser(url?: string): void {
    const app = new BrowserApp(this.actions, url);
    this.spawnWindow(app, "pocket-brave", 42, 82, 24);
  }

  private openStore(): void {
    const app = new StoreApp(this.kernel, this.actions);
    this.spawnWindow(app, "pocket-store", 22, 72, 20);
  }

  private openSftpManager(): void {
    const app = new SftpManagerApp(this.kernel, this.actions);
    this.spawnWindow(app, "sftp-gui", 20, 76, 20);
  }

  private openSshConnector(prefill?: { host?: string; username?: string; port?: number }): void {
    const app = new SshConnectorApp(this.actions, prefill);
    this.spawnWindow(app, "ssh-gui", 18, 66, 19);
  }

  private openSysMon(): void {
    const app = new SystemMonitorApp(this.kernel, this.actions);
    this.spawnWindow(app, "sysmon", 20, 64, 18);
  }

  private openSettings(): void {
    const app = new SettingsApp(this.kernel, this.actions);
    this.spawnWindow(app, "settings", 14, 66, 20);
  }

  private focusWindow(winId: number): void {
    const idx = this.windows.findIndex((w) => w.id === winId);
    if (idx === -1) return;
    const [win] = this.windows.splice(idx, 1);
    if (!win) return;
    win.minimized = false;
    this.windows.push(win);
    this.focusedId = win.id;
  }

  private closeWindow(winId: number): void {
    const idx = this.windows.findIndex((w) => w.id === winId);
    if (idx === -1) return;
    const [win] = this.windows.splice(idx, 1);
    if (win) {
      win.app.onClose?.();
      try {
        this.kernel.killProcess(win.pid);
      } catch {
        // Already killed via SysMon or shell
      }
    }
    const top = [...this.windows].reverse().find((w) => !w.minimized);
    this.focusedId = top?.id ?? null;
  }

  private toggleMaximize(win: WindowInstance): void {
    if (win.maximized && win.restoreRect) {
      win.x = win.restoreRect.x;
      win.y = win.restoreRect.y;
      win.w = win.restoreRect.w;
      win.h = win.restoreRect.h;
      win.maximized = false;
    } else {
      win.restoreRect = { x: win.x, y: win.y, w: win.w, h: win.h };
      win.x = 0;
      win.y = 0;
      win.w = this.screen.width;
      win.h = Math.max(8, this.screen.height - 1);
      win.maximized = true;
    }
  }

  private getStartMenuItems(): StartMenuItem[] {
    const tr = t(this.kernel.config.locale);
    return [
      { label: tr.menuSsh, action: () => this.openSshConnector() },
      { label: tr.menuSftp, action: () => this.openSftpManager() },
      { label: tr.menuFiles, action: () => this.openFiles() },
      { label: tr.menuTerminal, action: () => this.openTerminal() },
      { label: tr.menuBrowser, action: () => this.openBrowser() },
      { label: tr.menuStore, action: () => this.openStore() },
      { label: tr.menuSysMon, action: () => this.openSysMon() },
      { label: tr.menuSettings, action: () => this.openSettings() },
      { label: tr.menuReboot, action: () => this.finish("reboot") },
      { label: tr.menuShutdown, action: () => this.finish("shutdown") },
    ];
  }

  private handleEvent(ev: InputEvent): void {
    if (ev.type === "key") {
      this.handleKey(ev);
      this.render();
    } else {
      this.handleMouse(ev);
      if (ev.action === "move" || ev.action === "drag") {
        this.scheduleRender();
      } else {
        this.render();
      }
    }
  }

  private handleKey(ev: KeyEvent): void {
    // Debian-style global shortcuts
    if ((ev.ctrl && ev.alt && ev.name === "t") || (ev.alt && ev.name === "t") || ev.name === "f2") {
      this.startMenuOpen = false;
      this.openTerminal();
      this.showToast("Terminal aberto (atalho Debian)");
      return;
    }

    if (ev.alt && ev.name === "tab") {
      if (this.windows.length > 0) {
        const first = this.windows[0]!;
        this.focusWindow(first.id);
      }
      return;
    }

    if ((ev.alt && ev.name === "f4") || (ev.ctrl && ev.name === "w")) {
      if (this.focusedId !== null) this.closeWindow(this.focusedId);
      return;
    }

    if (ev.ctrl && ev.name === "q") {
      this.finish("shutdown");
      return;
    }

    if (ev.name === "f5" || (ev.ctrl && ev.name === "r")) {
      this.screen.buffer.invalidate();
      this.showToast("Tela redesenhada (F5)");
      return;
    }

    if (ev.name === "escape" && this.startMenuOpen) {
      this.startMenuOpen = false;
      return;
    }

    const activeWin = this.windows.find((w) => w.id === this.focusedId && !w.minimized);
    if (activeWin) {
      activeWin.app.onKey(ev);
    }
  }

  private handleMouse(ev: MouseEvent): void {
    this.mouseX = Math.max(0, Math.min(this.screen.width - 1, ev.x));
    this.mouseY = Math.max(0, Math.min(this.screen.height - 1, ev.y));

    if (ev.action === "up") {
      this.dragWindow = null;
      this.resizeWindow = null;
      this.dragIcon = null;
      return;
    }

    if (ev.action === "drag") {
      if (this.resizeWindow) {
        const win = this.windows.find((w) => w.id === this.resizeWindow!.winId);
        if (win && !win.maximized) {
          const { edge, startMouseX, startMouseY, startRect } = this.resizeWindow;
          const dx = ev.x - startMouseX;
          const dy = ev.y - startMouseY;
          const maxRight = this.screen.width;
          const maxBottom = Math.max(MIN_WIN_H, this.screen.height - 1);

          if (edge === "e" || edge === "se") {
            win.w = Math.max(MIN_WIN_W, Math.min(maxRight - win.x, startRect.w + dx));
          }
          if (edge === "s" || edge === "se") {
            win.h = Math.max(MIN_WIN_H, Math.min(maxBottom - win.y, startRect.h + dy));
          }
          if (edge === "w") {
            const rightEdge = startRect.x + startRect.w;
            const newX = Math.max(0, Math.min(rightEdge - MIN_WIN_W, startRect.x + dx));
            win.x = newX;
            win.w = rightEdge - newX;
          }
        }
        return;
      }
      if (this.dragWindow) {
        const win = this.windows.find((w) => w.id === this.dragWindow!.winId);
        if (win && !win.maximized) {
          win.x = Math.max(0, Math.min(this.screen.width - 10, ev.x - this.dragWindow.offsetX));
          win.y = Math.max(0, Math.min(this.screen.height - 4, ev.y - this.dragWindow.offsetY));
        }
        return;
      }
      if (this.dragIcon) {
        const ic = this.icons.find((i) => i.id === this.dragIcon!.iconId);
        if (ic) {
          ic.x = Math.max(1, Math.min(this.screen.width - 12, ev.x - this.dragIcon.offsetX));
          ic.y = Math.max(1, Math.min(this.screen.height - 4, ev.y - this.dragIcon.offsetY));
        }
        return;
      }
    }

    const taskbarY = this.screen.height - 1;

    // Start menu click handling
    if (this.startMenuOpen && ev.action === "down" && ev.button === "left") {
      const items = this.getStartMenuItems();
      const menuW = 28;
      const menuH = items.length + 2;
      const menuX = 0;
      const menuY = Math.max(0, taskbarY - menuH);
      if (ev.x >= menuX && ev.x < menuX + menuW && ev.y > menuY && ev.y < menuY + menuH - 1) {
        const idx = ev.y - menuY - 1;
        const picked = items[idx];
        this.startMenuOpen = false;
        picked?.action();
        return;
      }
      if (!(ev.y === taskbarY && ev.x < 14)) {
        this.startMenuOpen = false;
      }
    }

    // Taskbar clicks
    if (ev.y === taskbarY && ev.action === "down" && ev.button === "left") {
      if (ev.x < 14) {
        this.startMenuOpen = !this.startMenuOpen;
        return;
      }
      let tx = 15;
      for (const win of this.windows) {
        const label = ` ${win.app.getTitle().slice(0, 14)} `;
        if (ev.x >= tx && ev.x < tx + label.length) {
          if (this.focusedId === win.id && !win.minimized) {
            win.minimized = true;
            this.focusedId = null;
          } else {
            this.focusWindow(win.id);
          }
          return;
        }
        tx += label.length + 1;
      }
      return;
    }

    // Check windows from top to bottom (Z-order)
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const win = this.windows[i]!;
      if (win.minimized) continue;
      if (ev.x >= win.x && ev.x < win.x + win.w && ev.y >= win.y && ev.y < win.y + win.h) {
        if (ev.action === "down" || ev.action === "scroll") {
          this.focusWindow(win.id);
        }

        // Titlebar interactions
        if (ev.y === win.y && ev.action === "down" && ev.button === "left") {
          const closeX = win.x + win.w - 3;
          const maxX = win.x + win.w - 6;
          const minX = win.x + win.w - 9;
          if (ev.x >= closeX - 1 && ev.x <= closeX + 1) {
            this.closeWindow(win.id);
            return;
          }
          if (ev.x >= maxX - 1 && ev.x <= maxX + 1) {
            this.toggleMaximize(win);
            return;
          }
          if (ev.x >= minX - 1 && ev.x <= minX + 1) {
            win.minimized = true;
            this.focusedId = null;
            return;
          }
          this.dragWindow = { winId: win.id, offsetX: ev.x - win.x, offsetY: ev.y - win.y };
          return;
        }

        if (ev.y === win.y && ev.action === "doubleclick") {
          this.toggleMaximize(win);
          return;
        }

        // Window border / corner resize handle (when not maximized)
        if (!win.maximized && ev.action === "down" && ev.button === "left") {
          const onRight = ev.x >= win.x + win.w - 2 && ev.x <= win.x + win.w - 1;
          const onBottom = ev.y === win.y + win.h - 1;
          const onLeft = ev.x === win.x && ev.y > win.y;

          let edge: ResizeEdge | null = null;
          if (onRight && onBottom) edge = "se";
          else if (ev.x === win.x + win.w - 1 && ev.y > win.y) edge = "e";
          else if (onBottom && ev.x > win.x) edge = "s";
          else if (onLeft) edge = "w";

          if (edge) {
            this.resizeWindow = {
              winId: win.id,
              edge,
              startMouseX: ev.x,
              startMouseY: ev.y,
              startRect: { x: win.x, y: win.y, w: win.w, h: win.h },
            };
            return;
          }
        }

        // Forward to app client area
        const clientRect: Rect = { x: win.x + 1, y: win.y + 1, w: Math.max(1, win.w - 2), h: Math.max(1, win.h - 2) };
        if (
          ev.x >= clientRect.x &&
          ev.x < clientRect.x + clientRect.w &&
          ev.y >= clientRect.y &&
          ev.y < clientRect.y + clientRect.h
        ) {
          win.app.onMouse(ev, ev.x - clientRect.x, ev.y - clientRect.y, clientRect);
        }
        return;
      }
    }

    // Desktop icons
    for (const ic of this.icons) {
      if (ev.x >= ic.x && ev.x < ic.x + 12 && ev.y >= ic.y && ev.y <= ic.y + 2) {
        if (ev.action === "down" && ev.button === "left") {
          this.selectedIconId = ic.id;
          this.focusedId = null;
          this.dragIcon = { iconId: ic.id, offsetX: ev.x - ic.x, offsetY: ev.y - ic.y };
        } else if (ev.action === "doubleclick") {
          this.activateIcon(ic);
        }
        return;
      }
    }

    if (ev.action === "down" && ev.button === "left") {
      this.selectedIconId = null;
    }
  }

  private activateIcon(ic: DesktopIcon): void {
    if (ic.kind === "app") {
      if (ic.target === "ssh") this.openSshConnector();
      else if (ic.target === "sftp") this.openSftpManager();
      else if (ic.target === "terminal") this.openTerminal();
      else if (ic.target === "browser") this.openBrowser();
      else if (ic.target === "store") this.openStore();
      else if (ic.target === "files") this.openFiles();
      else if (ic.target === "sysmon") this.openSysMon();
      else if (ic.target === "settings") this.openSettings();
    } else if (ic.kind === "dir") {
      this.openFiles(ic.target);
    } else {
      this.openEditor(ic.target);
    }
  }

  private render(): void {
    const buf = this.screen.buffer;
    const t = this.theme;
    const w = this.screen.width;
    const h = this.screen.height;

    buf.setClip(null);
    buf.clear(t.desktopPatternFg, t.desktopBg, "·");

    // Subtle watermark top-right (shows SSH remote host when connected)
    const ssh = this.actions.getSshSession();
    const wmText = ssh
      ? `[SSH REMOTO: ${ssh.label} | ${ssh.info.osName}]`
      : `PocketOS 12 • ${this.kernel.config.hostname}`;
    buf.drawText(Math.max(1, w - wmText.length - 2), 1, wmText, {
      fg: ssh ? t.success : t.mutedFg,
      bg: t.desktopBg,
      bold: Boolean(ssh),
      dim: !ssh,
    });

    // Desktop icons
    for (const ic of this.icons) {
      const selected = ic.id === this.selectedIconId;
      const bg = selected ? t.selectionBg : t.desktopBg;
      const fg = selected ? t.selectionFg : ic.kind === "dir" ? t.accent : t.windowFg;
      buf.drawText(ic.x + 3, ic.y, ic.glyph, { fg, bg, bold: true });
      const trimmed = ic.label.slice(0, 12);
      const label = trimmed.padStart(Math.floor((12 + trimmed.length) / 2)).padEnd(12);
      buf.drawText(ic.x, ic.y + 1, label, { fg, bg, bold: selected }, 12);
    }

    // Windows in Z-order
    for (const win of this.windows) {
      if (win.minimized) continue;
      this.renderWindow(buf, win);
    }

    // Toast notification
    if (Date.now() < this.toastUntil && this.toastText) {
      const msg = ` ${this.toastText} `;
      const tx = Math.max(1, Math.floor((w - msg.length) / 2));
      buf.drawText(tx, Math.max(0, h - 3), msg, { fg: t.accentFg, bg: t.accent, bold: true }, w - 2);
    }

    // Taskbar
    this.renderTaskbar(buf, w, h);

    // Start menu popup
    if (this.startMenuOpen) {
      this.renderStartMenu(buf, h - 1);
    }

    // Mouse cursor always on top (strict 1-column glyph)
    buf.setClip(null);
    buf.setCell(this.mouseX, this.mouseY, "^", {
      fg: t.cursorFg,
      bg: t.cursorBg,
      bold: true,
    });

    this.screen.flush();
  }

  private renderWindow(buf: FrameBuffer, win: WindowInstance): void {
    const t = this.theme;
    const focused = win.id === this.focusedId;

    // Drop shadow
    if (!win.maximized) {
      buf.fillRect(
        { x: win.x + 2, y: win.y + 1, w: win.w, h: win.h },
        { fg: t.taskbarBg, bg: t.taskbarBg },
      );
    }

    const borderFg = focused ? t.windowBorderActive : t.windowBorderInactive;
    buf.fillRect({ x: win.x, y: win.y, w: win.w, h: win.h }, { fg: t.windowFg, bg: t.windowBg });
    buf.drawBox({ x: win.x, y: win.y, w: win.w, h: win.h }, { fg: borderFg, bg: t.windowBg }, focused);

    // Resize grip indicator on bottom-right corner
    if (!win.maximized) {
      buf.setCell(win.x + win.w - 1, win.y + win.h - 1, "╝", {
        fg: focused ? t.accent : t.mutedFg,
        bg: t.windowBg,
        bold: focused,
      });
    }

    // Titlebar
    const tbBg = focused ? t.titleBarActiveBg : t.titleBarInactiveBg;
    const tbFg = focused ? t.titleBarActiveFg : t.titleBarInactiveFg;
    buf.fillRect({ x: win.x + 1, y: win.y, w: Math.max(1, win.w - 2), h: 1 }, { fg: tbFg, bg: tbBg, bold: focused });
    buf.drawText(win.x + 2, win.y, win.app.getTitle(), { fg: tbFg, bg: tbBg, bold: focused }, Math.max(1, win.w - 13));

    // Window controls: [_] [+] [x]
    if (win.w >= 14) {
      buf.drawText(win.x + win.w - 10, win.y, "[_]", { fg: tbFg, bg: tbBg, bold: true });
      buf.drawText(win.x + win.w - 7, win.y, "[+]", { fg: tbFg, bg: tbBg, bold: true });
      buf.drawText(win.x + win.w - 4, win.y, "[x]", { fg: focused ? t.windowFg : tbFg, bg: t.danger, bold: true });
    }

    // Client area clipped
    const clientRect: Rect = {
      x: win.x + 1,
      y: win.y + 1,
      w: Math.max(1, win.w - 2),
      h: Math.max(1, win.h - 2),
    };
    buf.setClip(clientRect);
    win.app.render(buf, clientRect, t, focused);
    buf.setClip(null);
  }

  private renderTaskbar(buf: FrameBuffer, w: number, h: number): void {
    const t = this.theme;
    const y = h - 1;
    buf.fillRect({ x: 0, y, w, h: 1 }, { fg: t.taskbarFg, bg: t.taskbarBg });

    // Start button
    buf.drawText(0, y, " = PocketOS ", {
      fg: t.accentFg,
      bg: this.startMenuOpen ? t.success : t.accent,
      bold: true,
    });

    // Open windows
    let tx = 14;
    for (const win of this.windows) {
      const label = ` ${win.app.getTitle().slice(0, 14)} `;
      if (tx + label.length >= w - 26) break;
      const isFocused = win.id === this.focusedId && !win.minimized;
      buf.drawText(tx, y, label, {
        fg: isFocused ? t.selectionFg : t.mutedFg,
        bg: isFocused ? t.selectionBg : t.surfaceBg,
        bold: isFocused,
      });
      tx += label.length + 1;
    }

    // System tray (SSH badge, CPU, RAM, Clock)
    const ssh = this.actions.getSshSession();
    const clock = new Date().toTimeString().slice(0, 5);
    const tray = ssh
      ? ` [SSH:${ssh.info.hostname.slice(0, 12)}] RAM:${ssh.info.ramUsedMB}/${ssh.info.ramTotalMB}M ${clock} `
      : (() => {
          const stats = this.kernel.getStats();
          return ` CPU:${Math.round(stats.avgCpuPct)}%  RAM:${stats.ramUsedMB}/${stats.ramTotalMB}M  ${clock} `;
        })();
    buf.drawText(Math.max(tx, w - tray.length), y, tray, {
      fg: ssh ? t.success : t.taskbarFg,
      bg: t.taskbarBg,
      bold: true,
    });
  }

  private renderStartMenu(buf: FrameBuffer, taskbarY: number): void {
    const t = this.theme;
    const items = this.getStartMenuItems();
    const menuW = 28;
    const menuH = items.length + 2;
    const menuX = 0;
    const menuY = Math.max(0, taskbarY - menuH);

    buf.fillRect({ x: menuX, y: menuY, w: menuW, h: menuH }, { fg: t.windowFg, bg: t.windowBg });
    buf.drawBox({ x: menuX, y: menuY, w: menuW, h: menuH }, { fg: t.accent, bg: t.windowBg }, true);

    items.forEach((item, idx) => {
      const iy = menuY + 1 + idx;
      const hover = this.mouseX >= menuX + 1 && this.mouseX < menuX + menuW - 1 && this.mouseY === iy;
      const bg = hover ? t.accent : t.windowBg;
      const fg = hover ? t.accentFg : idx >= items.length - 1 ? t.danger : t.windowFg;
      buf.fillRect({ x: menuX + 1, y: iy, w: menuW - 2, h: 1 }, { fg, bg });
      buf.drawText(menuX + 2, iy, item.label, { fg, bg, bold: hover }, menuW - 4);
    });
  }
}
