export interface KeyEvent {
  type: "key";
  name: string;
  char: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  raw: string;
}

export type MouseAction = "move" | "down" | "up" | "drag" | "scroll" | "doubleclick";
export type MouseButton = "left" | "middle" | "right" | "none";

export interface MouseEvent {
  type: "mouse";
  action: MouseAction;
  button: MouseButton;
  x: number;
  y: number;
  scrollDelta?: number;
}

export type InputEvent = KeyEvent | MouseEvent;

const SGR_MOUSE_RE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/;

function decodeMouseButton(code: number): MouseButton {
  const b = code & 3;
  if (b === 0) return "left";
  if (b === 1) return "middle";
  if (b === 2) return "right";
  return "none";
}

function parseSgrMouse(match: RegExpMatchArray): MouseEvent {
  const code = Number.parseInt(match[1] ?? "0", 10);
  const x = Math.max(0, Number.parseInt(match[2] ?? "1", 10) - 1);
  const y = Math.max(0, Number.parseInt(match[3] ?? "1", 10) - 1);
  const suffix = match[4];

  if (code >= 64 && code <= 67) {
    return {
      type: "mouse",
      action: "scroll",
      button: "none",
      x,
      y,
      scrollDelta: code === 64 ? -1 : 1,
    };
  }

  const isMotion = (code & 32) !== 0;
  const button = decodeMouseButton(code);

  if (isMotion) {
    return {
      type: "mouse",
      action: button === "none" ? "move" : "drag",
      button,
      x,
      y,
    };
  }

  return {
    type: "mouse",
    action: suffix === "m" ? "up" : "down",
    button,
    x,
    y,
  };
}

function parseSpecialEscape(seq: string): { event: KeyEvent; length: number } | null {
  const table: Record<string, { name: string; shift?: boolean; alt?: boolean; ctrl?: boolean }> = {
    "\x1b[A": { name: "up" },
    "\x1b[B": { name: "down" },
    "\x1b[C": { name: "right" },
    "\x1b[D": { name: "left" },
    "\x1b[H": { name: "home" },
    "\x1b[F": { name: "end" },
    "\x1b[3~": { name: "delete" },
    "\x1b[5~": { name: "pageup" },
    "\x1b[6~": { name: "pagedown" },
    "\x1b[Z": { name: "tab", shift: true },
    "\x1bOP": { name: "f1" },
    "\x1bOQ": { name: "f2" },
    "\x1bOR": { name: "f3" },
    "\x1bOS": { name: "f4" },
    "\x1b[15~": { name: "f5" },
    "\x1b[1;3S": { name: "f4", alt: true },
    "\x1b[1;3P": { name: "f1", alt: true },
  };

  for (const [prefix, info] of Object.entries(table)) {
    if (seq.startsWith(prefix)) {
      return {
        length: prefix.length,
        event: {
          type: "key",
          name: info.name,
          char: "",
          ctrl: Boolean(info.ctrl),
          alt: Boolean(info.alt),
          shift: Boolean(info.shift),
          raw: prefix,
        },
      };
    }
  }

  // CSI u / xterm modified keys, e.g. Ctrl+Alt+T => \x1b[116;7u or \x1b[27;7;116~
  const csiU = seq.match(/^\x1b\[(\d+);(\d+)u/);
  if (csiU) {
    const codePoint = Number.parseInt(csiU[1] ?? "0", 10);
    const mod = Math.max(0, Number.parseInt(csiU[2] ?? "1", 10) - 1);
    const ch = String.fromCharCode(codePoint).toLowerCase();
    return {
      length: csiU[0].length,
      event: {
        type: "key",
        name: ch,
        char: ch,
        shift: (mod & 1) !== 0,
        alt: (mod & 2) !== 0,
        ctrl: (mod & 4) !== 0,
        raw: csiU[0],
      },
    };
  }

  return null;
}

export function parseInputChunk(data: string): InputEvent[] {
  const events: InputEvent[] = [];
  let i = 0;

  while (i < data.length) {
    const slice = data.slice(i);

    const mouseMatch = slice.match(SGR_MOUSE_RE);
    if (mouseMatch) {
      events.push(parseSgrMouse(mouseMatch));
      i += mouseMatch[0].length;
      continue;
    }

    if (slice[0] === "\x1b") {
      const special = parseSpecialEscape(slice);
      if (special) {
        events.push(special.event);
        i += special.length;
        continue;
      }

      // Alt + Tab (ESC + 0x09) must be checked before Ctrl+A..Z (1..26)
      if (slice.length >= 2) {
        const nextCode = slice.charCodeAt(1);
        if (nextCode === 9) {
          events.push({
            type: "key",
            name: "tab",
            char: "",
            ctrl: false,
            alt: true,
            shift: false,
            raw: slice.slice(0, 2),
          });
          i += 2;
          continue;
        }
        if (nextCode >= 1 && nextCode <= 26) {
          const letter = String.fromCharCode(nextCode + 96);
          events.push({
            type: "key",
            name: letter,
            char: "",
            ctrl: true,
            alt: true,
            shift: false,
            raw: slice.slice(0, 2),
          });
          i += 2;
          continue;
        }
        if (nextCode >= 32 && nextCode <= 126 && slice[1] !== "[") {
          const ch = slice[1]!;
          events.push({
            type: "key",
            name: ch.toLowerCase(),
            char: ch,
            ctrl: false,
            alt: true,
            shift: ch !== ch.toLowerCase(),
            raw: slice.slice(0, 2),
          });
          i += 2;
          continue;
        }
      }

      // Unknown CSI sequence: consume safely
      const unknownCsi = slice.match(/^\x1b\[[0-9;?]*[A-Za-z~]/);
      if (unknownCsi) {
        i += unknownCsi[0].length;
        continue;
      }

      events.push({
        type: "key",
        name: "escape",
        char: "",
        ctrl: false,
        alt: false,
        shift: false,
        raw: "\x1b",
      });
      i += 1;
      continue;
    }

    const code = slice.charCodeAt(0);
    if (code === 13 || code === 10) {
      events.push({ type: "key", name: "enter", char: "\n", ctrl: false, alt: false, shift: false, raw: slice[0]! });
    } else if (code === 9) {
      events.push({ type: "key", name: "tab", char: "\t", ctrl: false, alt: false, shift: false, raw: "\t" });
    } else if (code === 127 || code === 8) {
      events.push({ type: "key", name: "backspace", char: "", ctrl: false, alt: false, shift: false, raw: slice[0]! });
    } else if (code >= 1 && code <= 26) {
      const letter = String.fromCharCode(code + 96);
      events.push({ type: "key", name: letter, char: "", ctrl: true, alt: false, shift: false, raw: slice[0]! });
    } else if (code >= 32) {
      const ch = slice[0]!;
      events.push({
        type: "key",
        name: ch === " " ? "space" : ch.toLowerCase(),
        char: ch,
        ctrl: false,
        alt: false,
        shift: ch !== ch.toLowerCase(),
        raw: ch,
      });
    }
    i += 1;
  }

  return events;
}
