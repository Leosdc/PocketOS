import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FrameBuffer } from "../src/tui/buffer.js";
import { VtEmulator } from "../src/tui/vtEmulator.js";

describe("VtEmulator (Embedded SSH PTY inside PocketOS window)", () => {
  it("handles cursor positioning, 24-bit TrueColor, clear screen and alternate screen", () => {
    const vt = new VtEmulator(20, 5);
    vt.write("\x1b[2;3H\x1b[38;2;255;128;0mHI\x1b[0m");

    const fb = new FrameBuffer(20, 5);
    vt.renderToBuffer(fb, { x: 0, y: 0, w: 20, h: 5 }, false);
    const cellH = fb.getBackCell(2, 1);
    assert.equal(cellH?.char, "H");
    assert.equal(cellH?.fg, "#ff8000");

    // Enter alternate screen, draw, then leave and verify main screen restored
    vt.write("\x1b[?1049hALT\x1b[?1049l");
    vt.renderToBuffer(fb, { x: 0, y: 0, w: 20, h: 5 }, false);
    assert.equal(fb.getBackCell(2, 1)?.char, "H");

    // Tracks DECCKM application cursor keys (?1h/l) and mouse reporting (?1006h/l)
    vt.write("\x1b[?1h\x1b[?1006h");
    assert.equal(vt.applicationCursorKeys, true);
    assert.equal(vt.mouseReporting, true);
    vt.write("\x1b[?1l\x1b[?1006l");
    assert.equal(vt.applicationCursorKeys, false);
    assert.equal(vt.mouseReporting, false);
  });
});
