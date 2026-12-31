import { SshSession } from "../ssh/sshSession.js";
import { ThemeId, ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";

export interface WindowApp {
  readonly appType: string;
  getTitle(): string;
  render(buf: FrameBuffer, rect: Rect, theme: ThemePalette, focused: boolean): void;
  onKey(ev: KeyEvent): void;
  onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void;
  onTick?(): void;
  onClose?(): void;
}

export interface WindowInstance {
  id: number;
  pid: number;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized: boolean;
  maximized: boolean;
  restoreRect?: Rect;
  app: WindowApp;
}

export interface DesktopIcon {
  id: string;
  label: string;
  glyph: string;
  kind: "app" | "dir" | "file";
  target: string;
  x: number;
  y: number;
}

export interface FileClipboardItem {
  mode: "copy" | "cut";
  path: string;
  name: string;
  isRemote: boolean;
}

export interface DesktopActions {
  openTerminal(cwd?: string): void;
  openFiles(dirPath?: string): void;
  openEditor(filePath: string): void;
  openBrowser(url?: string): void;
  openStore(): void;
  openSftpManager(): void;
  openSshConnector(prefill?: { host?: string; username?: string; port?: number }): void;
  openSysMon(): void;
  openSettings(): void;
  setTheme(themeId: ThemeId): void;
  rebootToBios(): void;
  shutdown(): void;
  closeWindow(windowId: number): void;
  refreshDesktopIcons(): void;
  requestRender(): void;
  getSshSession(): SshSession | null;
  setSshSession(session: SshSession | null): void;
  runRemotePty(command: string): Promise<number>;
  getFileClipboard(): FileClipboardItem | null;
  setFileClipboard(item: FileClipboardItem | null): void;
}
