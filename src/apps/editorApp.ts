import { PocketKernel } from "../kernel/kernel.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { WindowApp } from "../wm/types.js";

export class EditorApp implements WindowApp {
  public readonly appType = "editor";
  private readonly kernel: PocketKernel;
  private readonly filePath: string;
  private lines: string[];
  private cursorRow = 0;
  private cursorCol = 0;
  private scrollRow = 0;
  private dirty = false;
  private status = "Ctrl+S ou clique em [Salvar] para gravar no disco virtual";

  constructor(kernel: PocketKernel, filePath: string) {
    this.kernel = kernel;
    this.filePath = filePath;
    const content = kernel.vfs.exists(filePath) ? kernel.vfs.readFile(filePath) : "";
    this.lines = content.split("\n");
    if (this.lines.length === 0) this.lines = [""];
  }

  public getTitle(): string {
    return `Editor — ${this.filePath}${this.dirty ? " *" : ""}`;
  }

  private save(): void {
    try {
      this.kernel.vfs.writeFile(this.filePath, this.lines.join("\n"), this.kernel.config.username);
      this.dirty = false;
      this.status = `Salvo com sucesso em ${this.filePath} (${new Date().toLocaleTimeString()})`;
    } catch (err) {
      this.status = `Erro ao salvar: ${(err as Error).message}`;
    }
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette, focused: boolean): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.surfaceBg });

    // Toolbar
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.windowBg });
    buf.drawText(rect.x + 1, rect.y, "[Salvar (Ctrl+S)]", { fg: theme.success, bg: theme.windowBg, bold: true });
    buf.drawText(
      rect.x + 20,
      rect.y,
      `Ln ${this.cursorRow + 1}, Col ${this.cursorCol + 1}`,
      { fg: theme.mutedFg, bg: theme.windowBg },
    );

    const bodyH = Math.max(1, rect.h - 2);
    if (this.cursorRow < this.scrollRow) this.scrollRow = this.cursorRow;
    if (this.cursorRow >= this.scrollRow + bodyH) this.scrollRow = this.cursorRow - bodyH + 1;

    const gutterW = 5;
    const textW = Math.max(1, rect.w - gutterW - 1);

    for (let row = 0; row < bodyH; row++) {
      const lineIdx = this.scrollRow + row;
      const y = rect.y + 1 + row;
      if (lineIdx >= this.lines.length) {
        buf.drawText(rect.x + 1, y, "~", { fg: theme.mutedFg, bg: theme.surfaceBg });
        continue;
      }
      const line = this.lines[lineIdx] ?? "";
      buf.drawText(rect.x, y, `${String(lineIdx + 1).padStart(4)} `, { fg: theme.mutedFg, bg: theme.surfaceBg });
      buf.drawText(rect.x + gutterW, y, line, { fg: theme.windowFg, bg: theme.surfaceBg }, textW);

      if (focused && lineIdx === this.cursorRow) {
        const cx = rect.x + gutterW + Math.min(this.cursorCol, textW - 1);
        const ch = line[this.cursorCol] ?? " ";
        buf.setCell(cx, y, ch, { fg: theme.surfaceBg, bg: theme.accent, bold: true });
      }
    }

    // Status bar
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.windowBg });
    buf.drawText(rect.x + 1, footY, this.status, { fg: theme.mutedFg, bg: theme.windowBg }, rect.w - 2);
  }

  public onKey(ev: KeyEvent): void {
    if (ev.ctrl && ev.name === "s") {
      this.save();
      return;
    }

    const line = this.lines[this.cursorRow] ?? "";
    if (ev.name === "up") {
      this.cursorRow = Math.max(0, this.cursorRow - 1);
      this.cursorCol = Math.min(this.cursorCol, (this.lines[this.cursorRow] ?? "").length);
    } else if (ev.name === "down") {
      this.cursorRow = Math.min(this.lines.length - 1, this.cursorRow + 1);
      this.cursorCol = Math.min(this.cursorCol, (this.lines[this.cursorRow] ?? "").length);
    } else if (ev.name === "left") {
      if (this.cursorCol > 0) this.cursorCol--;
      else if (this.cursorRow > 0) {
        this.cursorRow--;
        this.cursorCol = (this.lines[this.cursorRow] ?? "").length;
      }
    } else if (ev.name === "right") {
      if (this.cursorCol < line.length) this.cursorCol++;
      else if (this.cursorRow < this.lines.length - 1) {
        this.cursorRow++;
        this.cursorCol = 0;
      }
    } else if (ev.name === "home") {
      this.cursorCol = 0;
    } else if (ev.name === "end") {
      this.cursorCol = line.length;
    } else if (ev.name === "enter") {
      const before = line.slice(0, this.cursorCol);
      const after = line.slice(this.cursorCol);
      this.lines[this.cursorRow] = before;
      this.lines.splice(this.cursorRow + 1, 0, after);
      this.cursorRow++;
      this.cursorCol = 0;
      this.dirty = true;
    } else if (ev.name === "backspace") {
      if (this.cursorCol > 0) {
        this.lines[this.cursorRow] = line.slice(0, this.cursorCol - 1) + line.slice(this.cursorCol);
        this.cursorCol--;
        this.dirty = true;
      } else if (this.cursorRow > 0) {
        const prev = this.lines[this.cursorRow - 1] ?? "";
        this.cursorCol = prev.length;
        this.lines[this.cursorRow - 1] = prev + line;
        this.lines.splice(this.cursorRow, 1);
        this.cursorRow--;
        this.dirty = true;
      }
    } else if (!ev.ctrl && !ev.alt && ev.char) {
      this.lines[this.cursorRow] = line.slice(0, this.cursorCol) + ev.char + line.slice(this.cursorCol);
      this.cursorCol++;
      this.dirty = true;
    }
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action === "scroll") {
      const delta = (ev.scrollDelta ?? 0) > 0 ? 2 : -2;
      this.scrollRow = Math.max(0, Math.min(Math.max(0, this.lines.length - 1), this.scrollRow + delta));
      return;
    }

    if (ev.action === "down" && ev.button === "left") {
      if (localY === 0 && localX >= 1 && localX <= 17) {
        this.save();
        return;
      }
      if (localY >= 1 && localY < rect.h - 1) {
        const targetRow = this.scrollRow + (localY - 1);
        if (targetRow >= 0 && targetRow < this.lines.length) {
          this.cursorRow = targetRow;
          this.cursorCol = Math.max(0, Math.min((this.lines[targetRow] ?? "").length, localX - 5));
        }
      }
    }
  }
}
