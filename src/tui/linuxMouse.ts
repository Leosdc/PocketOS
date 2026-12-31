import fs from "node:fs";
import { MouseEvent } from "./input.js";

export interface Ps2Packet {
  left: boolean;
  right: boolean;
  middle: boolean;
  dx: number;
  dy: number;
}

/**
 * Decodes a standard 3-byte PS/2 mouse packet from Linux /dev/input/mice.
 */
export function decodePs2MousePacket(b0: number, b1: number, b2: number): Ps2Packet {
  const left = (b0 & 0x01) !== 0;
  const right = (b0 & 0x02) !== 0;
  const middle = (b0 & 0x04) !== 0;
  const dx = (b0 & 0x10) !== 0 ? b1 - 256 : b1;
  const dy = (b0 & 0x20) !== 0 ? b2 - 256 : b2;
  return { left, right, middle, dx, dy };
}

/**
 * Direct /dev/input/mice fallback driver for raw Linux virtual consoles (TERM=linux)
 * where the kernel fbcon does not emit VT100 SGR mouse escape sequences.
 */
export class LinuxConsoleMouse {
  private stream: fs.ReadStream | null = null;
  private fx = 40;
  private fy = 12;
  private prevLeft = false;
  private prevRight = false;
  private readonly getBounds: () => { width: number; height: number };
  private readonly onMouse: (ev: MouseEvent) => void;

  constructor(getBounds: () => { width: number; height: number }, onMouse: (ev: MouseEvent) => void) {
    this.getBounds = getBounds;
    this.onMouse = onMouse;
  }

  public start(): void {
    if (process.platform !== "linux" || process.env.TERM !== "linux") return;
    if (!fs.existsSync("/dev/input/mice")) return;

    const { width, height } = this.getBounds();
    this.fx = Math.floor(width / 2);
    this.fy = Math.floor(height / 2);

    try {
      this.stream = fs.createReadStream("/dev/input/mice", { highWaterMark: 3 });
      this.stream.on("data", (chunk: Buffer | string) => {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "binary") : chunk;
        for (let i = 0; i + 2 < buf.length; i += 3) {
          this.handlePacket(buf[i]!, buf[i + 1]!, buf[i + 2]!);
        }
      });
      this.stream.on("error", () => {
        this.stop();
      });
    } catch {
      this.stop();
    }
  }

  public stop(): void {
    if (this.stream) {
      try {
        this.stream.destroy();
      } catch {
        // Ignore close error
      }
      this.stream = null;
    }
  }

  private handlePacket(b0: number, b1: number, b2: number): void {
    const pkt = decodePs2MousePacket(b0, b1, b2);
    const { width, height } = this.getBounds();

    // Scale raw mouse counts into terminal cell coordinates
    this.fx = Math.max(0, Math.min(width - 1, this.fx + pkt.dx * 0.14));
    this.fy = Math.max(0, Math.min(height - 1, this.fy - pkt.dy * 0.09));

    const x = Math.round(this.fx);
    const y = Math.round(this.fy);

    if (pkt.left !== this.prevLeft) {
      this.prevLeft = pkt.left;
      this.onMouse({ type: "mouse", action: pkt.left ? "down" : "up", button: "left", x, y });
      return;
    }
    if (pkt.right !== this.prevRight) {
      this.prevRight = pkt.right;
      this.onMouse({ type: "mouse", action: pkt.right ? "down" : "up", button: "right", x, y });
      return;
    }
    if (pkt.dx !== 0 || pkt.dy !== 0) {
      this.onMouse({
        type: "mouse",
        action: pkt.left ? "drag" : "move",
        button: pkt.left ? "left" : "none",
        x,
        y,
      });
    }
  }
}
