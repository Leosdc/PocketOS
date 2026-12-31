import { PocketKernel } from "../kernel/kernel.js";
import { fetchUrl, sanitizeTerminalText } from "../net/httpClient.js";
import { DebianShell } from "../shell/shell.js";
import { EmbeddedPtyHandle, posixShellQuote } from "../ssh/sshSession.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { VtEmulator } from "../tui/vtEmulator.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

interface OutputLine {
  text: string;
  kind: "normal" | "prompt" | "error" | "info";
}

export class TerminalApp implements WindowApp {
  public readonly appType = "terminal";
  private readonly shell: DebianShell;
  private readonly actions: DesktopActions;
  private readonly windowIdGetter: () => number;
  private remoteCwd: string | null = null;
  private ptyHandle: EmbeddedPtyHandle | null = null;
  private vt: VtEmulator | null = null;
  private lastCols = 70;
  private lastRows = 18;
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
    this.actions = actions;
    this.windowIdGetter = windowIdGetter;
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
      onOpenSsh: (prefill) => actions.openSshConnector(prefill),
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
    const ssh = actions.getSshSession();
    if (ssh) {
      this.remoteCwd = initialCwd || ssh.info.homeDir;
      this.lines.push({
        text: `[SSH REMOTO] Conectado em ${ssh.label} (${ssh.info.osName}) — Comandos rodam no servidor!`,
        kind: "info",
      });
    } else {
      if (initialCwd && kernel.vfs.exists(initialCwd)) {
        this.shell.cwd = initialCwd;
      }
      this.lines.push({
        text: `PocketOS 12 (Debian Mini) — ${kernel.config.hostname} | Digite 'help', 'ssh user@host' ou 'neofetch'`,
        kind: "info",
      });
    }
  }

  private getActivePrompt(): string {
    const ssh = this.actions.getSshSession();
    if (ssh) {
      const cwd = this.remoteCwd || ssh.info.homeDir;
      return `[SSH] ${ssh.username}@${ssh.info.hostname}:${cwd}$`;
    }
    return this.shell.getPrompt();
  }

  public getTitle(): string {
    const ssh = this.actions.getSshSession();
    if (ssh && this.ptyHandle) return `[SSH PTY] ${this.remoteCwd || ssh.info.homeDir}`;
    if (ssh) return `[SSH] Terminal - ${this.remoteCwd || ssh.info.homeDir}`;
    return `Terminal - ${this.shell.cwd}`;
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
    this.lastCols = Math.max(10, rect.w);
    this.lastRows = Math.max(4, rect.h);

    // Embedded VT100 PTY mode: renders directly inside this PocketOS window!
    if (this.ptyHandle && this.vt) {
      if (this.vt.cols !== this.lastCols || this.vt.rows !== this.lastRows) {
        this.vt.resize(this.lastCols, this.lastRows);
        this.ptyHandle.resize(this.lastCols, this.lastRows);
      }
      this.vt.renderToBuffer(buf, rect, focused);
      return;
    }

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

    const promptLine = `${this.getActivePrompt()} ${this.inputBuffer}${focused ? "█" : ""}`;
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

  private async startEmbeddedPty(fullRemoteCmd: string): Promise<void> {
    const ssh = this.actions.getSshSession();
    if (!ssh) return;

    this.vt = new VtEmulator(this.lastCols, this.lastRows);
    try {
      this.ptyHandle = await ssh.openEmbeddedPty(
        fullRemoteCmd,
        this.lastCols,
        this.lastRows,
        (chunk) => {
          this.vt?.write(chunk);
          this.actions.requestRender();
        },
        (code) => {
          this.ptyHandle = null;
          this.vt = null;
          this.pushOutput(`[Processo encerrado (codigo ${code})]`, "info");
          this.actions.requestRender();
        },
      );
      this.actions.requestRender();
    } catch (err) {
      this.ptyHandle = null;
      this.vt = null;
      this.pushOutput(`Erro ao abrir PTY embutido: ${(err as Error).message}`, "error");
      this.actions.requestRender();
    }
  }

  private async executeRemoteCommand(cmd: string): Promise<void> {
    const ssh = this.actions.getSshSession();
    if (!ssh) return;
    const trimmed = cmd.trim();
    if (!trimmed) return;

    if (trimmed === "clear") {
      this.lines = [];
      this.scrollOffset = 0;
      this.actions.requestRender();
      return;
    }
    if (trimmed === "exit") {
      this.actions.closeWindow(this.windowIdGetter());
      return;
    }
    const cwd = this.remoteCwd || ssh.info.homeDir;
    if (trimmed.startsWith("nano ") || trimmed.startsWith("edit ")) {
      const target = trimmed.split(/\s+/)[1] ?? "untitled.txt";
      const full = target.startsWith("/") ? target : `${cwd.replace(/\/+$/, "")}/${target}`;
      this.actions.openEditor(full);
      return;
    }
    if (trimmed === "files") {
      this.actions.openFiles(cwd);
      return;
    }

    const INTERACTIVE_BINS = new Set([
      "agyio", "htop", "btop", "top", "vim", "nvim", "vi", "tmux", "screen",
      "mc", "ncdu", "less", "more", "watch", "lazydocker", "lazygit", "alsamixer", "nmtui",
    ]);

    try {
      if (trimmed === "cd" || trimmed.startsWith("cd ")) {
        const arg = trimmed === "cd" ? ssh.info.homeDir : trimmed.slice(3).trim();
        const res = await ssh.exec(`cd ${posixShellQuote(cwd)} && cd ${posixShellQuote(arg)} && pwd`);
        if (res.code === 0 && res.stdout.trim()) {
          this.remoteCwd = res.stdout.trim();
        } else if (res.stderr) {
          this.pushOutput(res.stderr, "error");
        }
      } else {
        const isExplicitPty = trimmed.startsWith("pty ") || trimmed.startsWith("tty ");
        const actualCmd = isExplicitPty ? trimmed.slice(4).trim() : trimmed;
        const firstToken = actualCmd.split(/\s+/)[0] ?? "";
        const inner = `cd ${posixShellQuote(cwd)} && ${actualCmd}`;
        const fullRemoteCmd = `bash -lic ${posixShellQuote(inner)}`;

        if (isExplicitPty || INTERACTIVE_BINS.has(firstToken)) {
          await this.startEmbeddedPty(fullRemoteCmd);
          return;
        }

        const res = await ssh.exec(fullRemoteCmd);
        const combined = `${res.stdout}\n${res.stderr}`.toLowerCase();
        if (
          res.code !== 0 &&
          (combined.includes("not a terminal") ||
            combined.includes("not a tty") ||
            combined.includes("requires a terminal"))
        ) {
          await this.startEmbeddedPty(fullRemoteCmd);
          return;
        }

        if (res.stdout) this.pushOutput(res.stdout, "normal");
        if (res.stderr) {
          const cleanErr = res.stderr
            .split("\n")
            .filter(
              (line) =>
                !line.includes("cannot set terminal process group") &&
                !line.includes("no job control in this shell") &&
                !line.includes("Inappropriate ioctl for device"),
            )
            .join("\n")
            .trim();
          if (cleanErr) this.pushOutput(cleanErr, "error");
        }
      }
    } catch (err) {
      this.pushOutput(`ssh exec erro: ${(err as Error).message}`, "error");
    }
    this.actions.requestRender();
  }

  public onKey(ev: KeyEvent): void {
    // Forward all keystrokes directly into the embedded remote PTY!
    if (this.ptyHandle) {
      let payload = ev.raw;
      if (ev.name === "enter") payload = "\r";
      else if (ev.name === "backspace") payload = "\x7f";
      else if (this.vt?.applicationCursorKeys) {
        if (ev.name === "up") payload = "\x1bOA";
        else if (ev.name === "down") payload = "\x1bOB";
        else if (ev.name === "right") payload = "\x1bOC";
        else if (ev.name === "left") payload = "\x1bOD";
      }
      if (payload) this.ptyHandle.write(payload);
      return;
    }

    if (ev.name === "enter") {
      const cmd = this.inputBuffer;
      this.lines.push({ text: `${this.getActivePrompt()} ${cmd}`, kind: "prompt" });
      this.inputBuffer = "";
      this.historyIdx = -1;
      this.scrollOffset = 0;

      if (this.actions.getSshSession()) {
        if (cmd.trim() && this.shell.history[this.shell.history.length - 1] !== cmd.trim()) {
          this.shell.history.push(cmd.trim());
        }
        void this.executeRemoteCommand(cmd);
        return;
      }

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

  public onMouse(ev: MouseEvent, localX: number, localY: number): void {
    // Forward SGR mouse clicks/scroll directly to embedded PTY (e.g. tmux panes, exploreio, htop)
    if (this.ptyHandle && this.vt?.mouseReporting) {
      const col = Math.max(1, localX + 1);
      const row = Math.max(1, localY + 1);
      if (ev.action === "scroll") {
        const code = (ev.scrollDelta ?? 0) < 0 ? 64 : 65;
        this.ptyHandle.write(`\x1b[<${code};${col};${row}M`);
        return;
      }
      const btnCode = ev.button === "left" ? 0 : ev.button === "middle" ? 1 : ev.button === "right" ? 2 : 3;
      if (ev.action === "down") {
        this.ptyHandle.write(`\x1b[<${btnCode};${col};${row}M`);
      } else if (ev.action === "up") {
        this.ptyHandle.write(`\x1b[<${btnCode};${col};${row}m`);
      } else if (ev.action === "drag" && btnCode < 3) {
        this.ptyHandle.write(`\x1b[<${btnCode + 32};${col};${row}M`);
      }
      return;
    }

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
