import { PocketKernel } from "../kernel/kernel.js";
import { sanitizeTerminalText } from "../net/httpClient.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";
import { detectLanguage, highlightLine, styleForToken, SyntaxLang } from "./syntaxHighlight.js";

export class EditorApp implements WindowApp {
  public readonly appType = "editor";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;
  private readonly filePath: string;
  private readonly isRemote: boolean;
  private readonly lang: SyntaxLang;
  private lines: string[] = [""];
  private lineClipboard = "";
  private cursorRow = 0;
  private cursorCol = 0;
  private scrollRow = 0;
  private dirty = false;
  private status = "Ctrl+S Salvar | Ctrl+C Copiar linha | Ctrl+X Recortar | Ctrl+V Colar";

  constructor(kernel: PocketKernel, actions: DesktopActions, filePath: string) {
    this.kernel = kernel;
    this.actions = actions;
    this.filePath = filePath;
    this.lang = detectLanguage(filePath);
    const ssh = actions.getSshSession();
    this.isRemote = Boolean(ssh && ssh.isConnected);

    if (this.isRemote && ssh) {
      this.status = `Baixando ${filePath} via SFTP...`;
      void (async () => {
        try {
          const content = await ssh.readFile(filePath);
          this.lines = sanitizeTerminalText(content).split("\n");
          if (this.lines.length === 0) this.lines = [""];
          this.status = `Remoto (${ssh.label}) | Ctrl+S salva direto no servidor!`;
        } catch (err) {
          this.status = `Erro SFTP ao abrir: ${(err as Error).message}`;
        }
        actions.requestRender();
      })();
    } else {
      const content = kernel.vfs.exists(filePath) ? kernel.vfs.readFile(filePath) : "";
      this.lines = content.split("\n");
      if (this.lines.length === 0) this.lines = [""];
    }
  }

  public getTitle(): string {
    const prefix = this.isRemote ? "[SSH] Editor" : "Editor";
    return `${prefix} - ${this.filePath}${this.dirty ? " *" : ""}`;
  }

  private async save(): Promise<void> {
    const text = this.lines.join("\n");
    const ssh = this.actions.getSshSession();
    try {
      if (this.isRemote && ssh) {
        this.status = `Enviando ${this.filePath} via SFTP...`;
        this.actions.requestRender();
        await ssh.writeFile(this.filePath, text);
        this.dirty = false;
        this.status = `Salvo no servidor (${ssh.label}) as ${new Date().toLocaleTimeString()}`;
      } else {
        this.kernel.vfs.writeFile(this.filePath, text, this.kernel.config.username);
        this.dirty = false;
        this.status = `Salvo localmente em ${this.filePath} (${new Date().toLocaleTimeString()})`;
      }
    } catch (err) {
      this.status = `Erro ao salvar: ${(err as Error).message}`;
    }
    this.actions.requestRender();
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette, focused: boolean): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.surfaceBg });

    // Toolbar
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.windowBg });
    buf.drawText(rect.x + 1, rect.y, "[Salvar ^S]", { fg: theme.success, bg: theme.windowBg, bold: true });
    buf.drawText(rect.x + 13, rect.y, "[Cop ^C]", { fg: theme.accent, bg: theme.windowBg, bold: true });
    buf.drawText(rect.x + 22, rect.y, "[Rec ^X]", { fg: theme.warning, bg: theme.windowBg, bold: true });
    buf.drawText(rect.x + 31, rect.y, "[Col ^V]", { fg: theme.success, bg: theme.windowBg, bold: true });
    buf.drawText(
      rect.x + 41,
      rect.y,
      `[${this.lang.toUpperCase()}] Ln ${this.cursorRow + 1}, Col ${this.cursorCol + 1}`,
      { fg: theme.mutedFg, bg: theme.windowBg },
      Math.max(1, rect.w - 42),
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

      // Render line with syntax highlighting
      const spans = highlightLine(line, this.lang);
      let col = 0;
      for (const span of spans) {
        if (col >= textW) break;
        const st = styleForToken(span.role, theme);
        const remaining = textW - col;
        buf.drawText(
          rect.x + gutterW + col,
          y,
          span.text,
          { fg: st.fg, bg: theme.surfaceBg, bold: st.bold, dim: st.dim },
          remaining,
        );
        col += span.text.length;
      }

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

  private copyLine(): void {
    this.lineClipboard = this.lines[this.cursorRow] ?? "";
    this.status = `Linha ${this.cursorRow + 1} copiada (Ctrl+V para colar).`;
  }

  private cutLine(): void {
    this.lineClipboard = this.lines[this.cursorRow] ?? "";
    if (this.lines.length > 1) {
      this.lines.splice(this.cursorRow, 1);
      this.cursorRow = Math.min(this.cursorRow, this.lines.length - 1);
    } else {
      this.lines[0] = "";
    }
    this.cursorCol = 0;
    this.dirty = true;
    this.status = "Linha recortada (Ctrl+V para colar).";
  }

  private pasteLine(): void {
    if (!this.lineClipboard) return;
    this.lines.splice(this.cursorRow + 1, 0, this.lineClipboard);
    this.cursorRow++;
    this.cursorCol = this.lineClipboard.length;
    this.dirty = true;
    this.status = "Linha colada.";
  }

  public onKey(ev: KeyEvent): void {
    if (ev.ctrl && ev.name === "s") {
      void this.save();
      return;
    }
    if (ev.ctrl && ev.name === "c") {
      this.copyLine();
      return;
    }
    if (ev.ctrl && ev.name === "x") {
      this.cutLine();
      return;
    }
    if (ev.ctrl && ev.name === "v") {
      this.pasteLine();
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
    } else if (ev.name === "pageup") {
      this.cursorRow = Math.max(0, this.cursorRow - 10);
      this.cursorCol = Math.min(this.cursorCol, (this.lines[this.cursorRow] ?? "").length);
    } else if (ev.name === "pagedown") {
      this.cursorRow = Math.min(this.lines.length - 1, this.cursorRow + 10);
      this.cursorCol = Math.min(this.cursorCol, (this.lines[this.cursorRow] ?? "").length);
    } else if (ev.name === "delete") {
      if (this.cursorCol < line.length) {
        this.lines[this.cursorRow] = line.slice(0, this.cursorCol) + line.slice(this.cursorCol + 1);
        this.dirty = true;
      } else if (this.cursorRow < this.lines.length - 1) {
        this.lines[this.cursorRow] = line + (this.lines[this.cursorRow + 1] ?? "");
        this.lines.splice(this.cursorRow + 1, 1);
        this.dirty = true;
      }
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
      if (localY === 0) {
        if (localX >= 1 && localX <= 11) void this.save();
        else if (localX >= 13 && localX <= 20) this.copyLine();
        else if (localX >= 22 && localX <= 29) this.cutLine();
        else if (localX >= 31 && localX <= 38) this.pasteLine();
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
