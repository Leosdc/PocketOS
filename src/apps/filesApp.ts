import { PocketKernel } from "../kernel/kernel.js";
import { VfsNode } from "../kernel/types.js";
import { normalizeVfsPath } from "../kernel/vfs.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

export class FilesApp implements WindowApp {
  public readonly appType = "files";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;
  private currentDir: string;
  private selectedIdx = 0;
  private scrollOffset = 0;
  private statusMsg = "Duplo clique ou Enter para abrir";
  private createMode: "dir" | "file" | null = null;
  private createName = "";

  constructor(kernel: PocketKernel, actions: DesktopActions, startDir?: string) {
    this.kernel = kernel;
    this.actions = actions;
    this.currentDir = startDir && kernel.vfs.exists(startDir) ? normalizeVfsPath(startDir) : kernel.homeDir;
  }

  public getTitle(): string {
    return `Arquivos — ${this.currentDir}`;
  }

  private getEntries(): VfsNode[] {
    try {
      return this.kernel.vfs.listDir(this.currentDir);
    } catch {
      this.currentDir = "/";
      return this.kernel.vfs.listDir("/");
    }
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });

    // Toolbar row (localY = 0)
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, rect.y, "[^ Subir]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 11, rect.y, "[+Pasta]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 20, rect.y, "[+Arq]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 27, rect.y, "[Excluir]", { fg: theme.danger, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 37, rect.y, "[Term]", { fg: theme.warning, bg: theme.surfaceBg, bold: true });

    // Path bar (localY = 1)
    buf.drawText(
      rect.x + 1,
      rect.y + 1,
      `Caminho: ${this.currentDir}`,
      { fg: theme.mutedFg, bg: theme.windowBg },
      rect.w - 2,
    );

    const entries = this.getEntries();
    if (this.selectedIdx >= entries.length) {
      this.selectedIdx = Math.max(0, entries.length - 1);
    }

    const listY = rect.y + 2;
    const listH = Math.max(1, rect.h - 3);
    if (this.selectedIdx < this.scrollOffset) this.scrollOffset = this.selectedIdx;
    if (this.selectedIdx >= this.scrollOffset + listH) this.scrollOffset = this.selectedIdx - listH + 1;

    if (entries.length === 0) {
      buf.drawText(rect.x + 2, listY + 1, "(pasta vazia)", { fg: theme.mutedFg, bg: theme.windowBg });
    } else {
      for (let row = 0; row < listH; row++) {
        const idx = this.scrollOffset + row;
        const item = entries[idx];
        if (!item) break;
        const selected = idx === this.selectedIdx;
        const bg = selected ? theme.selectionBg : theme.windowBg;
        const fg = selected ? theme.selectionFg : item.type === "dir" ? theme.accent : theme.windowFg;
        buf.fillRect({ x: rect.x, y: listY + row, w: rect.w, h: 1 }, { fg, bg });

        const icon = item.type === "dir" ? "> [DIR] " : "  [TXT] ";
        const meta =
          item.type === "dir"
            ? `${Object.keys(item.children ?? {}).length} itens`
            : `${item.content?.length ?? 0} B`;
        const line = `${icon}${item.name}`;
        buf.drawText(rect.x + 1, listY + row, line, { fg, bg, bold: item.type === "dir" || selected }, rect.w - 12);
        buf.drawText(rect.x + rect.w - 10, listY + row, meta.padStart(9), { fg: theme.mutedFg, bg }, 9);
      }
    }

    // Footer / create prompt (localY = rect.h - 1)
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    if (this.createMode) {
      const label = this.createMode === "dir" ? "Nova pasta: " : "Novo arquivo: ";
      buf.drawText(
        rect.x + 1,
        footY,
        `${label}${this.createName}█  (Enter=Criar, Esc=Cancelar)`,
        { fg: theme.success, bg: theme.surfaceBg, bold: true },
        rect.w - 2,
      );
    } else {
      buf.drawText(rect.x + 1, footY, this.statusMsg, { fg: theme.mutedFg, bg: theme.surfaceBg }, rect.w - 2);
    }
  }

  private openSelected(): void {
    const entries = this.getEntries();
    const item = entries[this.selectedIdx];
    if (!item) return;
    const fullPath = this.currentDir === "/" ? `/${item.name}` : `${this.currentDir}/${item.name}`;
    if (item.type === "dir") {
      this.currentDir = fullPath;
      this.selectedIdx = 0;
      this.scrollOffset = 0;
      this.statusMsg = `Pasta aberta: ${fullPath}`;
    } else {
      this.actions.openEditor(fullPath);
      this.statusMsg = `Abrindo ${item.name} no Editor`;
    }
  }

  private goUp(): void {
    if (this.currentDir === "/") return;
    this.currentDir = normalizeVfsPath(`${this.currentDir}/..`);
    this.selectedIdx = 0;
    this.scrollOffset = 0;
  }

  private deleteSelected(): void {
    const entries = this.getEntries();
    const item = entries[this.selectedIdx];
    if (!item) return;
    const fullPath = this.currentDir === "/" ? `/${item.name}` : `${this.currentDir}/${item.name}`;
    try {
      this.kernel.vfs.remove(fullPath, true);
      this.statusMsg = `Removido: ${item.name}`;
      this.actions.refreshDesktopIcons();
    } catch (err) {
      this.statusMsg = (err as Error).message;
    }
  }

  public onKey(ev: KeyEvent): void {
    if (this.createMode) {
      if (ev.name === "escape") {
        this.createMode = null;
        this.createName = "";
        return;
      }
      if (ev.name === "enter") {
        const clean = this.createName.trim().replace(/\//g, "");
        if (clean) {
          const dest = this.currentDir === "/" ? `/${clean}` : `${this.currentDir}/${clean}`;
          try {
            if (this.createMode === "dir") {
              this.kernel.vfs.mkdir(dest, false, this.kernel.config.username);
            } else {
              this.kernel.vfs.writeFile(dest, "", this.kernel.config.username);
            }
            this.statusMsg = `Criado: ${clean}`;
            this.actions.refreshDesktopIcons();
          } catch (err) {
            this.statusMsg = (err as Error).message;
          }
        }
        this.createMode = null;
        this.createName = "";
        return;
      }
      if (ev.name === "backspace") {
        this.createName = this.createName.slice(0, -1);
      } else if (ev.char && !ev.ctrl && !ev.alt) {
        this.createName += ev.char;
      }
      return;
    }

    const entries = this.getEntries();
    if (ev.name === "up") this.selectedIdx = Math.max(0, this.selectedIdx - 1);
    else if (ev.name === "down") this.selectedIdx = Math.min(Math.max(0, entries.length - 1), this.selectedIdx + 1);
    else if (ev.name === "enter") this.openSelected();
    else if (ev.name === "backspace") this.goUp();
    else if (ev.name === "delete") this.deleteSelected();
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action === "scroll") {
      const entries = this.getEntries();
      const delta = (ev.scrollDelta ?? 0) > 0 ? 1 : -1;
      this.selectedIdx = Math.max(0, Math.min(Math.max(0, entries.length - 1), this.selectedIdx + delta));
      return;
    }

    if (ev.action === "down" && ev.button === "left") {
      if (localY === 0) {
        if (localX >= 1 && localX <= 9) this.goUp();
        else if (localX >= 11 && localX <= 18) {
          this.createMode = "dir";
          this.createName = "";
        } else if (localX >= 20 && localX <= 25) {
          this.createMode = "file";
          this.createName = "";
        } else if (localX >= 27 && localX <= 35) this.deleteSelected();
        else if (localX >= 37 && localX <= 42) this.actions.openTerminal(this.currentDir);
        return;
      }

      if (localY >= 2 && localY < rect.h - 1) {
        const idx = this.scrollOffset + (localY - 2);
        const entries = this.getEntries();
        if (idx >= 0 && idx < entries.length) {
          this.selectedIdx = idx;
        }
      }
      return;
    }

    if (ev.action === "doubleclick" && localY >= 2 && localY < rect.h - 1) {
      const idx = this.scrollOffset + (localY - 2);
      const entries = this.getEntries();
      if (idx >= 0 && idx < entries.length) {
        this.selectedIdx = idx;
        this.openSelected();
      }
    }
  }
}
