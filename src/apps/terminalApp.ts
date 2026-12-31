import { PocketKernel } from "../kernel/kernel.js";
import { fetchUrl, sanitizeTerminalText } from "../net/httpClient.js";
import { DebianShell } from "../shell/shell.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

interface OutputLine {
  text: string;
  kind: "normal" | "prompt" | "error" | "info";
}

export class TerminalApp implements WindowApp {
  public readonly appType = "terminal";
  private readonly shell: DebianShell;
  private lines: OutputLine[] = [];
  private inputBuffer = "";
  private historyIdx = -1;
  private scrollOffset = 0;

  constructor(
    kernel: PocketKernel,
    actions: DesktopActions,
    windowIdGetter: () => number,
    initialCwd?: string,
  ) {
    this.shell = new DebianShell(kernel, {
      onClear: () => {
        this.lines = [];
        this.scrollOffset = 0;
      },
      onExit: () => {
        actions.closeWindow(windowIdGetter());
      },
      onOpenEditor: (filePath) => actions.openEditor(filePath),
      onOpenFiles: (dirPath) => actions.openFiles(dirPath),
      onOpenBrowser: (url) => actions.openBrowser(url),
      onOpenSysMon: () => actions.openSysMon(),
      onReboot: () => actions.rebootToBios(),
      onShutdown: () => actions.shutdown(),
      onCurl: (url, headOnly) => {
        void this.runAsyncCurl(url, headOnly, actions);
      },
      onWget: (url, destPath) => {
        void this.runAsyncWget(kernel, url, destPath, actions);
      },
    });
    if (initialCwd && kernel.vfs.exists(initialCwd)) {
      this.shell.cwd = initialCwd;
    }

    this.lines.push({
      text: `PocketOS 12 (Debian Mini) — ${kernel.config.hostname} | Digite 'help' ou 'neofetch'`,
      kind: "info",
    });
  }

  public getTitle(): string {
    return `Terminal — ${this.shell.cwd}`;
  }

  private pushOutput(text: string, kind: OutputLine["kind"]): void {
    for (const l of sanitizeTerminalText(text).split("\n")) {
      this.lines.push({ text: l, kind });
    }
    if (this.lines.length > 400) {
      this.lines = this.lines.slice(-400);
    }
  }

  private async runAsyncCurl(url: string, headOnly: boolean, actions: DesktopActions): Promise<void> {
    try {
      const res = await fetchUrl(url, { method: headOnly ? "HEAD" : "GET" });
      if (headOnly) {
        const hdrs = Object.entries(res.headers)
          .slice(0, 14)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n");
        this.pushOutput(`HTTP ${res.status} ${res.statusText} (${res.elapsedMs}ms)\n${hdrs}`, "info");
      } else {
        const preview = res.body.slice(0, 2400);
        this.pushOutput(preview + (res.body.length > 2400 ? "\n... [saida truncada no terminal]" : ""), "normal");
      }
    } catch (err) {
      this.pushOutput(`curl: erro ao conectar em ${url}: ${(err as Error).message}`, "error");
    }
    actions.requestRender();
  }

  private async runAsyncWget(
    kernel: PocketKernel,
    url: string,
    destPath: string,
    actions: DesktopActions,
  ): Promise<void> {
    try {
      const res = await fetchUrl(url);
      kernel.vfs.writeFile(destPath, res.body, this.shell.currentUser);
      actions.refreshDesktopIcons();
      this.pushOutput(
        `[wget] Salvo ${destPath} (${res.body.length} bytes, HTTP ${res.status}, ${res.elapsedMs}ms)`,
        "info",
      );
    } catch (err) {
      this.pushOutput(`wget: falha ao baixar ${url}: ${(err as Error).message}`, "error");
    }
    actions.requestRender();
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette, focused: boolean): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.surfaceBg });
    const innerW = Math.max(1, rect.w - 2);
    const innerH = Math.max(1, rect.h);

    // Build wrapped display lines
    const display: OutputLine[] = [];
    for (const line of this.lines) {
      const wrapped = wrapText(line.text, innerW);
      for (const w of wrapped) {
        display.push({ text: w, kind: line.kind });
      }
    }

    const promptLine = `${this.shell.getPrompt()} ${this.inputBuffer}${focused ? "█" : ""}`;
    for (const w of wrapText(promptLine, innerW)) {
      display.push({ text: w, kind: "prompt" });
    }

    const maxScroll = Math.max(0, display.length - innerH);
    this.scrollOffset = Math.max(0, Math.min(this.scrollOffset, maxScroll));
    const startIdx = Math.max(0, display.length - innerH - this.scrollOffset);

    for (let row = 0; row < innerH; row++) {
      const item = display[startIdx + row];
      if (!item) continue;
      let fg = theme.windowFg;
      let bold = false;
      if (item.kind === "prompt") {
        fg = theme.success;
        bold = true;
      } else if (item.kind === "error") {
        fg = theme.danger;
      } else if (item.kind === "info") {
        fg = theme.accent;
      }
      buf.drawText(rect.x + 1, rect.y + row, item.text, { fg, bg: theme.surfaceBg, bold }, innerW);
    }
  }

  public onKey(ev: KeyEvent): void {
    if (ev.name === "enter") {
      const cmd = this.inputBuffer;
      this.lines.push({ text: `${this.shell.getPrompt()} ${cmd}`, kind: "prompt" });
      this.inputBuffer = "";
      this.historyIdx = -1;
      this.scrollOffset = 0;

      const res = this.shell.execute(cmd);
      if (res.output) {
        const kind = res.exitCode === 0 ? "normal" : "error";
        for (const l of res.output.split("\n")) {
          this.lines.push({ text: l, kind });
        }
      }
      if (this.lines.length > 400) {
        this.lines = this.lines.slice(-400);
      }
      return;
    }

    if (ev.name === "tab") {
      this.inputBuffer = this.shell.autocomplete(this.inputBuffer);
      return;
    }

    if (ev.name === "backspace") {
      this.inputBuffer = this.inputBuffer.slice(0, -1);
      return;
    }

    if (ev.ctrl && ev.name === "l") {
      this.lines = [];
      this.scrollOffset = 0;
      return;
    }

    if (ev.ctrl && ev.name === "c") {
      this.lines.push({ text: `${this.shell.getPrompt()} ${this.inputBuffer}^C`, kind: "prompt" });
      this.inputBuffer = "";
      return;
    }

    if (ev.name === "up") {
      const hist = this.shell.history;
      if (hist.length === 0) return;
      if (this.historyIdx === -1) this.historyIdx = hist.length - 1;
      else this.historyIdx = Math.max(0, this.historyIdx - 1);
      this.inputBuffer = hist[this.historyIdx] ?? "";
      return;
    }

    if (ev.name === "down") {
      const hist = this.shell.history;
      if (this.historyIdx === -1) return;
      if (this.historyIdx >= hist.length - 1) {
        this.historyIdx = -1;
        this.inputBuffer = "";
      } else {
        this.historyIdx++;
        this.inputBuffer = hist[this.historyIdx] ?? "";
      }
      return;
    }

    if (ev.name === "pageup") {
      this.scrollOffset += 5;
      return;
    }

    if (ev.name === "pagedown") {
      this.scrollOffset = Math.max(0, this.scrollOffset - 5);
      return;
    }

    if (!ev.ctrl && !ev.alt && ev.char) {
      this.inputBuffer += ev.char;
      this.scrollOffset = 0;
    }
  }

  public onMouse(ev: MouseEvent): void {
    if (ev.action === "scroll") {
      if ((ev.scrollDelta ?? 0) < 0) this.scrollOffset += 3;
      else this.scrollOffset = Math.max(0, this.scrollOffset - 3);
    }
  }
}

function wrapText(text: string, width: number): string[] {
  if (width <= 1) return [text.slice(0, 1)];
  if (text.length === 0) return [""];
  const out: string[] = [];
  for (let i = 0; i < text.length; i += width) {
    out.push(text.slice(i, i + width));
  }
  return out;
}
