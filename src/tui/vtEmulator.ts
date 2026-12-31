import { FrameBuffer, Rect } from "./buffer.js";

interface VtCell {
  char: string;
  fg: string;
  bg: string;
  bold: boolean;
  dim: boolean;
  underline: boolean;
  inverse: boolean;
}

const ANSI_16 = [
  "#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
  "#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff",
];

function rgbHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function color256ToHex(n: number): string {
  if (n < 16) return ANSI_16[n] ?? "#ffffff";
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return rgbHex(v, v, v);
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36);
  const g = Math.floor((idx % 36) / 6);
  const b = idx % 6;
  const step = (v: number) => (v === 0 ? 0 : 55 + v * 40);
  return rgbHex(step(r), step(g), step(b));
}

function blankCell(fg: string, bg: string): VtCell {
  return { char: " ", fg, bg, bold: false, dim: false, underline: false, inverse: false };
}

export class VtEmulator {
  public cols: number;
  public rows: number;
  public cx = 0;
  public cy = 0;
  public showCursor = true;
  public applicationCursorKeys = false;
  public mouseReporting = false;

  private defaultFg: string;
  private defaultBg: string;
  private fg: string;
  private bg: string;
  private bold = false;
  private dim = false;
  private underline = false;
  private inverse = false;

  private grid: VtCell[][];
  private savedGrid: VtCell[][] | null = null;
  private savedCursor = { cx: 0, cy: 0 };
  private scrollTop = 0;
  private scrollBottom: number;
  private pending = "";

  constructor(cols: number, rows: number, defaultFg = "#e5e9f0", defaultBg = "#101520") {
    this.cols = Math.max(10, cols);
    this.rows = Math.max(4, rows);
    this.defaultFg = defaultFg;
    this.defaultBg = defaultBg;
    this.fg = defaultFg;
    this.bg = defaultBg;
    this.scrollBottom = this.rows - 1;
    this.grid = this.createGrid(this.cols, this.rows);
  }

  private createGrid(cols: number, rows: number): VtCell[][] {
    return Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => blankCell(this.defaultFg, this.defaultBg)),
    );
  }

  public resize(newCols: number, newRows: number): void {
    const c = Math.max(10, newCols);
    const r = Math.max(4, newRows);
    if (c === this.cols && r === this.rows) return;
    const next = this.createGrid(c, r);
    const minR = Math.min(r, this.rows);
    const minC = Math.min(c, this.cols);
    for (let y = 0; y < minR; y++) {
      for (let x = 0; x < minC; x++) {
        next[y]![x] = this.grid[y]![x]!;
      }
    }
    this.cols = c;
    this.rows = r;
    this.grid = next;
    this.scrollTop = 0;
    this.scrollBottom = this.rows - 1;
    this.cx = Math.min(this.cx, this.cols - 1);
    this.cy = Math.min(this.cy, this.rows - 1);
  }

  public write(chunk: string): void {
    const data = this.pending + chunk;
    this.pending = "";
    let i = 0;

    while (i < data.length) {
      const ch = data[i]!;

      if (ch === "\x1b") {
        const rest = data.slice(i);
        // OSC sequence: ESC ] ... BEL or ESC \
        if (rest.startsWith("\x1b]")) {
          const belIdx = rest.indexOf("\x07");
          const stIdx = rest.indexOf("\x1b\\");
          let endIdx = -1;
          let step = 1;
          if (belIdx !== -1 && (stIdx === -1 || belIdx < stIdx)) {
            endIdx = belIdx;
            step = 1;
          } else if (stIdx !== -1) {
            endIdx = stIdx;
            step = 2;
          }
          if (endIdx === -1) {
            this.pending = rest;
            return;
          }
          i += endIdx + step;
          continue;
        }

        // CSI sequence: ESC [ ... finalByte
        if (rest.startsWith("\x1b[")) {
          const csi = rest.match(/^\x1b\[([0-9;?]*)([A-Za-z@`])/);
          if (!csi) {
            if (rest.length < 32) {
              this.pending = rest;
              return;
            }
            i += 2;
            continue;
          }
          this.handleCsi(csi[1] ?? "", csi[2]!);
          i += csi[0].length;
          continue;
        }

        // Two-byte escape (ESC M = reverse index, ESC 7/8 = save/restore, ESC ( B = charset)
        if (rest.length < 2) {
          this.pending = rest;
          return;
        }
        const next = rest[1]!;
        if (next === "(" || next === ")" || next === "#" ) {
          if (rest.length < 3) {
            this.pending = rest;
            return;
          }
          i += 3;
          continue;
        }
        if (next === "M") {
          if (this.cy === this.scrollTop) this.scrollDown(1);
          else this.cy = Math.max(0, this.cy - 1);
        } else if (next === "7") {
          this.savedCursor = { cx: this.cx, cy: this.cy };
        } else if (next === "8") {
          this.cx = Math.min(this.cols - 1, this.savedCursor.cx);
          this.cy = Math.min(this.rows - 1, this.savedCursor.cy);
        }
        i += 2;
        continue;
      }

      if (ch === "\r") {
        this.cx = 0;
      } else if (ch === "\n") {
        this.lineFeed();
      } else if (ch === "\b") {
        this.cx = Math.max(0, this.cx - 1);
      } else if (ch === "\t") {
        this.cx = Math.min(this.cols - 1, ((this.cx >> 3) + 1) << 3);
      } else if (ch.charCodeAt(0) >= 32) {
        this.putChar(ch);
      }
      i++;
    }
  }

  private putChar(ch: string): void {
    if (this.cx >= this.cols) {
      this.cx = 0;
      this.lineFeed();
    }
    const row = this.grid[this.cy];
    if (row && this.cx >= 0 && this.cx < this.cols) {
      row[this.cx] = {
        char: ch,
        fg: this.fg,
        bg: this.bg,
        bold: this.bold,
        dim: this.dim,
        underline: this.underline,
        inverse: this.inverse,
      };
    }
    this.cx++;
  }

  private lineFeed(): void {
    if (this.cy >= this.scrollBottom) {
      this.scrollUp(1);
    } else {
      this.cy++;
    }
  }

  private scrollUp(count: number): void {
    for (let k = 0; k < count; k++) {
      this.grid.splice(this.scrollTop, 1);
      this.grid.splice(
        this.scrollBottom,
        0,
        Array.from({ length: this.cols }, () => blankCell(this.defaultFg, this.defaultBg)),
      );
    }
  }

  private scrollDown(count: number): void {
    for (let k = 0; k < count; k++) {
      this.grid.splice(this.scrollBottom, 1);
      this.grid.splice(
        this.scrollTop,
        0,
        Array.from({ length: this.cols }, () => blankCell(this.defaultFg, this.defaultBg)),
      );
    }
  }

  private handleCsi(rawParams: string, cmd: string): void {
    const isPrivate = rawParams.startsWith("?");
    const cleanParams = isPrivate ? rawParams.slice(1) : rawParams;
    const nums = cleanParams ? cleanParams.split(";").map((p) => Number.parseInt(p, 10) || 0) : [];
    const p1 = nums[0] ?? 0;
    const p2 = nums[1] ?? 0;

    if (isPrivate) {
      if (cmd === "h" || cmd === "l") {
        const enable = cmd === "h";
        for (const n of nums) {
          if (n === 1) this.applicationCursorKeys = enable;
          else if (n === 1000 || n === 1002 || n === 1003 || n === 1006) this.mouseReporting = enable;
          else if (n === 25) this.showCursor = enable;
          else if (n === 1049 || n === 1047 || n === 47) {
            if (enable && !this.savedGrid) {
              this.savedGrid = this.grid;
              this.savedCursor = { cx: this.cx, cy: this.cy };
              this.grid = this.createGrid(this.cols, this.rows);
              this.cx = 0;
              this.cy = 0;
            } else if (!enable && this.savedGrid) {
              this.grid = this.savedGrid;
              this.savedGrid = null;
              this.cx = Math.min(this.cols - 1, this.savedCursor.cx);
              this.cy = Math.min(this.rows - 1, this.savedCursor.cy);
            }
          }
        }
      }
      return;
    }

    switch (cmd) {
      case "H":
      case "f":
        this.cy = Math.max(0, Math.min(this.rows - 1, (p1 || 1) - 1));
        this.cx = Math.max(0, Math.min(this.cols - 1, (p2 || 1) - 1));
        break;
      case "A":
        this.cy = Math.max(0, this.cy - (p1 || 1));
        break;
      case "B":
        this.cy = Math.min(this.rows - 1, this.cy + (p1 || 1));
        break;
      case "C":
        this.cx = Math.min(this.cols - 1, this.cx + (p1 || 1));
        break;
      case "D":
        this.cx = Math.max(0, this.cx - (p1 || 1));
        break;
      case "G":
        this.cx = Math.max(0, Math.min(this.cols - 1, (p1 || 1) - 1));
        break;
      case "d":
        this.cy = Math.max(0, Math.min(this.rows - 1, (p1 || 1) - 1));
        break;
      case "J":
        this.eraseDisplay(p1);
        break;
      case "K":
        this.eraseLine(p1);
        break;
      case "L":
        for (let k = 0; k < (p1 || 1); k++) {
          this.grid.splice(this.scrollBottom, 1);
          this.grid.splice(
            this.cy,
            0,
            Array.from({ length: this.cols }, () => blankCell(this.defaultFg, this.defaultBg)),
          );
        }
        break;
      case "M":
        for (let k = 0; k < (p1 || 1); k++) {
          this.grid.splice(this.cy, 1);
          this.grid.splice(
            this.scrollBottom,
            0,
            Array.from({ length: this.cols }, () => blankCell(this.defaultFg, this.defaultBg)),
          );
        }
        break;
      case "S":
        this.scrollUp(p1 || 1);
        break;
      case "T":
        this.scrollDown(p1 || 1);
        break;
      case "r":
        this.scrollTop = Math.max(0, (p1 || 1) - 1);
        this.scrollBottom = Math.min(this.rows - 1, (p2 || this.rows) - 1);
        this.cx = 0;
        this.cy = 0;
        break;
      case "s":
        this.savedCursor = { cx: this.cx, cy: this.cy };
        break;
      case "u":
        this.cx = Math.min(this.cols - 1, this.savedCursor.cx);
        this.cy = Math.min(this.rows - 1, this.savedCursor.cy);
        break;
      case "m":
        this.applySgr(nums.length > 0 ? nums : [0]);
        break;
    }
  }

  private eraseDisplay(mode: number): void {
    if (mode === 2 || mode === 3) {
      this.grid = this.createGrid(this.cols, this.rows);
      return;
    }
    if (mode === 0) {
      this.eraseLine(0);
      for (let y = this.cy + 1; y < this.rows; y++) {
        this.grid[y] = Array.from({ length: this.cols }, () => blankCell(this.defaultFg, this.defaultBg));
      }
    } else if (mode === 1) {
      this.eraseLine(1);
      for (let y = 0; y < this.cy; y++) {
        this.grid[y] = Array.from({ length: this.cols }, () => blankCell(this.defaultFg, this.defaultBg));
      }
    }
  }

  private eraseLine(mode: number): void {
    const row = this.grid[this.cy];
    if (!row) return;
    const start = mode === 0 ? this.cx : 0;
    const end = mode === 1 ? this.cx + 1 : this.cols;
    for (let x = Math.max(0, start); x < Math.min(this.cols, end); x++) {
      row[x] = blankCell(this.defaultFg, this.defaultBg);
    }
  }

  private applySgr(codes: number[]): void {
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]!;
      if (c === 0) {
        this.fg = this.defaultFg;
        this.bg = this.defaultBg;
        this.bold = false;
        this.dim = false;
        this.underline = false;
        this.inverse = false;
      } else if (c === 1) this.bold = true;
      else if (c === 2) this.dim = true;
      else if (c === 4) this.underline = true;
      else if (c === 7) this.inverse = true;
      else if (c === 22) {
        this.bold = false;
        this.dim = false;
      } else if (c === 24) this.underline = false;
      else if (c === 27) this.inverse = false;
      else if (c >= 30 && c <= 37) this.fg = ANSI_16[c - 30]!;
      else if (c === 39) this.fg = this.defaultFg;
      else if (c >= 40 && c <= 47) this.bg = ANSI_16[c - 40]!;
      else if (c === 49) this.bg = this.defaultBg;
      else if (c >= 90 && c <= 97) this.fg = ANSI_16[c - 90 + 8]!;
      else if (c >= 100 && c <= 107) this.bg = ANSI_16[c - 100 + 8]!;
      else if ((c === 38 || c === 48) && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        const hex = color256ToHex(codes[i + 2]!);
        if (c === 38) this.fg = hex;
        else this.bg = hex;
        i += 2;
      } else if (
        (c === 38 || c === 48) &&
        codes[i + 1] === 2 &&
        codes[i + 4] !== undefined
      ) {
        const hex = rgbHex(codes[i + 2]!, codes[i + 3]!, codes[i + 4]!);
        if (c === 38) this.fg = hex;
        else this.bg = hex;
        i += 4;
      }
    }
  }

  public renderToBuffer(buf: FrameBuffer, rect: Rect, focused: boolean): void {
    const maxR = Math.min(rect.h, this.rows);
    const maxC = Math.min(rect.w, this.cols);
    for (let y = 0; y < maxR; y++) {
      const row = this.grid[y]!;
      for (let x = 0; x < maxC; x++) {
        const cell = row[x]!;
        const fg = cell.inverse ? cell.bg : cell.fg;
        const bg = cell.inverse ? cell.fg : cell.bg;
        buf.setCell(rect.x + x, rect.y + y, cell.char, {
          fg,
          bg,
          bold: cell.bold,
          dim: cell.dim,
          underline: cell.underline,
        });
      }
    }

    if (focused && this.showCursor && this.cy < maxR && this.cx < maxC) {
      const c = this.grid[this.cy]?.[this.cx];
      if (c) {
        buf.setCell(rect.x + this.cx, rect.y + this.cy, c.char, {
          fg: c.bg,
          bg: c.fg,
          bold: true,
        });
      }
    }
  }
}
