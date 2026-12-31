import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FrameBuffer } from "../src/tui/buffer.js";

describe("FrameBuffer anti-corruption rendering", () => {
  it("wraps diff in synchronized output and never writes bottom-right corner cell", () => {
    const fb = new FrameBuffer(10, 4);
    fb.clear("#ffffff", "#000000", " ");
    fb.setCell(9, 3, "X", { fg: "#ff0000", bg: "#000000" });

    const out = fb.renderDiff();
    assert.ok(out.startsWith("\x1b[?2026h"));
    assert.ok(out.endsWith("\x1b[?2026l"));
    assert.equal(out.includes("\x1b[4;10H"), false);
  });

  it("forces explicit cursor positioning after non-ASCII characters", () => {
    const fb = new FrameBuffer(10, 2);
    fb.clear("#ffffff", "#000000", " ");
    fb.renderDiff();

    fb.drawText(0, 0, "áB", { fg: "#ffffff", bg: "#000000" });
    const out = fb.renderDiff();
    // After 'á' at (0,0), 'B' at (1,0) MUST emit explicit CUP \x1b[1;2H
    assert.ok(out.includes("\x1b[1;2H"));
  });
});
