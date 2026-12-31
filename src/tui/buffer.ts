export interface CellStyle {
  fg: string;
  bg: string;
  bold?: boolean;
  dim?: boolean;
  underline?: boolean;
}

export interface Cell {
  char: string;
  fg: string;
  bg: string;
  bold: boolean;
  dim: boolean;
  underline: boolean;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const rgbCache = new Map<string, [number, number, number]>();

export function hexToRgb(hex: string): [number, number, number] {
  const cached = rgbCache.get(hex);
  if (cached) return cached;
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const num = Number.parseInt(clean, 16);
  const rgb: [number, number, number] = Number.isNaN(num)
    ? [255, 255, 255]
    : [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  rgbCache.set(hex, rgb);
  return rgb;
}

function makeCell(char = " ", fg = "#ffffff", bg = "#000000"): Cell {
  return { char, fg, bg, bold: false, dim: false, underline: false };
}

function cellsEqual(a: Cell, b: Cell): boolean {
  return (
    a.char === b.char &&
    a.fg === b.fg &&
    a.bg === b.bg &&
    a.bold === b.bold &&
    a.dim === b.dim &&
    a.underline === b.underline
  );
}

export class FrameBuffer {
  public width: number;
  public height: number;
  private front: Cell[];
  private back: Cell[];
  private clip: Rect | null = null;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const total = this.width * this.height;
    this.front = Array.from({ length: total }, () => makeCell("\0", "", ""));
    this.back = Array.from({ length: total }, () => makeCell());
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const total = this.width * this.height;
    this.front = Array.from({ length: total }, () => makeCell("\0", "", ""));
    this.back = Array.from({ length: total }, () => makeCell());
    this.clip = null;
  }

  public invalidate(): void {
    for (let i = 0; i < this.front.length; i++) {
      const c = this.front[i];
      if (c) c.char = "\0";
    }
  }

  public setClip(rect: Rect | null): void {
    this.clip = rect;
  }

  public clear(fg: string, bg: string, char = " "): void {
    for (let i = 0; i < this.back.length; i++) {
      const c = this.back[i];
      if (!c) continue;
      c.char = char;
      c.fg = fg;
      c.bg = bg;
      c.bold = false;
      c.dim = false;
      c.underline = false;
    }
  }

  public setCell(x: number, y: number, char: string, style: CellStyle): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    if (this.clip) {
      if (
        ix < this.clip.x ||
        iy < this.clip.y ||
        ix >= this.clip.x + this.clip.w ||
        iy >= this.clip.y + this.clip.h
      ) {
        return;
      }
    }
    const cell = this.back[iy * this.width + ix];
    if (!cell) return;
    cell.char = char.length > 0 ? char[0]! : " ";
    cell.fg = style.fg;
    cell.bg = style.bg;
    cell.bold = Boolean(style.bold);
    cell.dim = Boolean(style.dim);
    cell.underline = Boolean(style.underline);
  }

  public getBackCell(x: number, y: number): Cell | undefined {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return undefined;
    return this.back[iy * this.width + ix];
  }

  public drawText(x: number, y: number, text: string, style: CellStyle, maxWidth?: number): void {
    const limit = maxWidth ?? text.length;
    let col = 0;
    for (const ch of text) {
      if (col >= limit) break;
      this.setCell(x + col, y, ch, style);
      col++;
    }
  }

  public fillRect(rect: Rect, style: CellStyle, char = " "): void {
    for (let dy = 0; dy < rect.h; dy++) {
      for (let dx = 0; dx < rect.w; dx++) {
        this.setCell(rect.x + dx, rect.y + dy, char, style);
      }
    }
  }

  public drawBox(rect: Rect, style: CellStyle, rounded = true): void {
    if (rect.w < 2 || rect.h < 2) return;
    const tl = rounded ? "╭" : "┌";
    const tr = rounded ? "╮" : "┐";
    const bl = rounded ? "╰" : "└";
    const br = rounded ? "╯" : "┘";
    const h = "─";
    const v = "│";

    this.setCell(rect.x, rect.y, tl, style);
    this.setCell(rect.x + rect.w - 1, rect.y, tr, style);
    this.setCell(rect.x, rect.y + rect.h - 1, bl, style);
    this.setCell(rect.x + rect.w - 1, rect.y + rect.h - 1, br, style);

    for (let dx = 1; dx < rect.w - 1; dx++) {
      this.setCell(rect.x + dx, rect.y, h, style);
      this.setCell(rect.x + dx, rect.y + rect.h - 1, h, style);
    }
    for (let dy = 1; dy < rect.h - 1; dy++) {
      this.setCell(rect.x, rect.y + dy, v, style);
      this.setCell(rect.x + rect.w - 1, rect.y + dy, v, style);
    }
  }

  public renderDiff(): string {
    const out: string[] = [];
    let lastFg = "";
    let lastBg = "";
    let lastFlags = -1;
    let cursorX = -1;
    let cursorY = -1;

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        // Never write to the bottom-right corner cell (w-1, h-1):
        // VT100 / Windows Terminal triggers auto-wrap + 1-line scroll there,
        // which desynchronizes the entire screen from the double-buffer.
        if (y === this.height - 1 && x === this.width - 1) continue;

        const idx = y * this.width + x;
        const next = this.back[idx];
        const prev = this.front[idx];
        if (!next || !prev || cellsEqual(next, prev)) continue;

        if (cursorY !== y || cursorX !== x) {
          out.push(`\x1b[${y + 1};${x + 1}H`);
        }

        const flags = (next.bold ? 1 : 0) | (next.dim ? 2 : 0) | (next.underline ? 4 : 0);
        if (flags !== lastFlags) {
          out.push("\x1b[0m");
          if (next.bold) out.push("\x1b[1m");
          if (next.dim) out.push("\x1b[2m");
          if (next.underline) out.push("\x1b[4m");
          lastFlags = flags;
          lastFg = "";
          lastBg = "";
        }

        if (next.fg !== lastFg) {
          const [r, g, b] = hexToRgb(next.fg);
          out.push(`\x1b[38;2;${r};${g};${b}m`);
          lastFg = next.fg;
        }

        if (next.bg !== lastBg) {
          const [r, g, b] = hexToRgb(next.bg);
          out.push(`\x1b[48;2;${r};${g};${b}m`);
          lastBg = next.bg;
        }

        out.push(next.char);
        prev.char = next.char;
        prev.fg = next.fg;
        prev.bg = next.bg;
        prev.bold = next.bold;
        prev.dim = next.dim;
        prev.underline = next.underline;

        // If char is non-ASCII, force explicit cursor positioning on the next cell
        // so ambiguous-width glyphs can never cause horizontal cursor drift.
        if (next.char.charCodeAt(0) > 127) {
          cursorX = -1;
          cursorY = -1;
        } else {
          cursorX = x + 1;
          cursorY = y;
        }
      }
    }

    if (out.length > 0) {
      out.push("\x1b[0m");
      return `\x1b[?2026h${out.join("")}\x1b[?2026l`;
    }
    return "";
  }
}
