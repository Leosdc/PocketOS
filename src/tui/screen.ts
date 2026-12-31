import { FrameBuffer } from "./buffer.js";
import { InputEvent, MouseEvent, parseInputChunk } from "./input.js";
import { LinuxConsoleMouse } from "./linuxMouse.js";

type EventHandler = (event: InputEvent) => void;
type ResizeHandler = (width: number, height: number) => void;

export class TerminalScreen {
  public readonly buffer: FrameBuffer;
  private active = false;
  private listeners = new Set<EventHandler>();
  private resizeListeners = new Set<ResizeHandler>();
  private lastClick = { time: 0, x: -1, y: -1, button: "" };
  private pendingEscape = "";
  private linuxMouse: LinuxConsoleMouse | null = null;

  private readonly onStdinDataBound: (chunk: Buffer | string) => void;
  private readonly onStdoutResizeBound: () => void;

  constructor() {
    const cols = process.stdout.columns || 120;
    const rows = process.stdout.rows || 36;
    this.buffer = new FrameBuffer(cols, rows);
    this.onStdinDataBound = (chunk) => this.handleData(chunk);
    this.onStdoutResizeBound = () => this.handleResize();
  }

  public get width(): number {
    return this.buffer.width;
  }

  public get height(): number {
    return this.buffer.height;
  }

  public start(): void {
    if (this.active) return;
    this.active = true;

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", this.onStdinDataBound);
    process.stdout.on("resize", this.onStdoutResizeBound);

    // Enter alternate screen, disable auto-wrap (?7l), hide cursor, enable SGR any-event mouse tracking
    process.stdout.write("\x1b[?1049h\x1b[?7l\x1b[?25l\x1b[?1003h\x1b[?1006h\x1b[2J");
    this.buffer.invalidate();

    // Direct /dev/input/mice fallback when running on bare Linux tty (TERM=linux)
    this.linuxMouse = new LinuxConsoleMouse(
      () => ({ width: this.width, height: this.height }),
      (mouseEv) => this.emitMouseWithDoubleClick(mouseEv),
    );
    this.linuxMouse.start();
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;

    this.linuxMouse?.stop();
    this.linuxMouse = null;

    process.stdin.off("data", this.onStdinDataBound);
    process.stdout.off("resize", this.onStdoutResizeBound);

    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // Ignore raw mode restore error on closing stream
      }
    }
    process.stdin.pause();

    // Disable mouse tracking, re-enable auto-wrap (?7h), show cursor, reset attributes, leave alternate screen
    process.stdout.write("\x1b[?1003l\x1b[?1006l\x1b[?7h\x1b[?25h\x1b[0m\x1b[?1049l");
  }

  public onEvent(handler: EventHandler): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  public onResize(handler: ResizeHandler): () => void {
    this.resizeListeners.add(handler);
    return () => this.resizeListeners.delete(handler);
  }

  public flush(): void {
    if (!this.active) return;
    const diff = this.buffer.renderDiff();
    if (diff.length > 0) {
      process.stdout.write(diff);
    }
  }

  private handleResize(): void {
    const cols = process.stdout.columns || 120;
    const rows = process.stdout.rows || 36;
    this.buffer.resize(cols, rows);
    for (const handler of this.resizeListeners) {
      handler(cols, rows);
    }
  }

  private handleData(chunk: Buffer | string): void {
    let text = this.pendingEscape + (typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    this.pendingEscape = "";

    // Buffer incomplete trailing CSI/SGR mouse escape sequence across stdin chunks
    const incompleteTail = text.match(/\x1b\[<?[0-9;]*$/);
    if (incompleteTail && incompleteTail.index !== undefined) {
      this.pendingEscape = incompleteTail[0];
      text = text.slice(0, incompleteTail.index);
    }

    if (!text) return;
    const events = parseInputChunk(text);
    for (const ev of events) {
      if (ev.type === "mouse") {
        this.emitMouseWithDoubleClick(ev);
      } else {
        this.dispatch(ev);
      }
    }
  }

  private emitMouseWithDoubleClick(ev: MouseEvent): void {
    this.dispatch(ev);
    if (ev.action === "down" && ev.button === "left") {
      const now = Date.now();
      const isDouble =
        now - this.lastClick.time < 420 &&
        Math.abs(ev.x - this.lastClick.x) <= 1 &&
        Math.abs(ev.y - this.lastClick.y) <= 1 &&
        this.lastClick.button === ev.button;

      if (isDouble) {
        const dbl: MouseEvent = { ...ev, action: "doubleclick" };
        this.lastClick = { time: 0, x: -1, y: -1, button: "" };
        this.dispatch(dbl);
      } else {
        this.lastClick = { time: now, x: ev.x, y: ev.y, button: ev.button };
      }
    }
  }

  private dispatch(ev: InputEvent): void {
    for (const handler of this.listeners) {
      handler(ev);
    }
  }
}
