import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseInputChunk } from "../src/tui/input.js";
import { decodePs2MousePacket } from "../src/tui/linuxMouse.js";

describe("TUI Input Parser (SGR Mouse & Debian Shortcuts)", () => {
  it("parses SGR mouse move, down, up, drag and scroll", () => {
    const move = parseInputChunk("\x1b[<35;12;8M")[0];
    assert.deepEqual(move, { type: "mouse", action: "move", button: "none", x: 11, y: 7 });

    const down = parseInputChunk("\x1b[<0;20;10M")[0];
    assert.deepEqual(down, { type: "mouse", action: "down", button: "left", x: 19, y: 9 });

    const drag = parseInputChunk("\x1b[<32;25;10M")[0];
    assert.deepEqual(drag, { type: "mouse", action: "drag", button: "left", x: 24, y: 9 });

    const up = parseInputChunk("\x1b[<0;25;10m")[0];
    assert.deepEqual(up, { type: "mouse", action: "up", button: "left", x: 24, y: 9 });

    const scroll = parseInputChunk("\x1b[<64;5;5M")[0];
    assert.deepEqual(scroll, { type: "mouse", action: "scroll", button: "none", x: 4, y: 4, scrollDelta: -1 });
  });

  it("parses Ctrl+Alt+T, Alt+T, Alt+Tab and arrow keys", () => {
    const ctrlAltT = parseInputChunk("\x1b\x14")[0];
    assert.equal(ctrlAltT?.type, "key");
    if (ctrlAltT?.type === "key") {
      assert.equal(ctrlAltT.name, "t");
      assert.equal(ctrlAltT.ctrl, true);
      assert.equal(ctrlAltT.alt, true);
    }

    const altT = parseInputChunk("\x1bt")[0];
    assert.equal(altT?.type, "key");
    if (altT?.type === "key") {
      assert.equal(altT.name, "t");
      assert.equal(altT.alt, true);
    }

    const altTab = parseInputChunk("\x1b\t")[0];
    assert.equal(altTab?.type, "key");
    if (altTab?.type === "key") {
      assert.equal(altTab.name, "tab");
      assert.equal(altTab.alt, true);
    }

    const up = parseInputChunk("\x1b[A")[0];
    assert.equal(up?.type, "key");
    if (up?.type === "key") {
      assert.equal(up.name, "up");
    }
  });

  it("decodes Linux /dev/input/mice 3-byte PS/2 packets", () => {
    const moveRightUp = decodePs2MousePacket(0x09, 10, 5); // left pressed, dx=+10, dy=+5
    assert.equal(moveRightUp.left, true);
    assert.equal(moveRightUp.right, false);
    assert.equal(moveRightUp.dx, 10);
    assert.equal(moveRightUp.dy, 5);

    const moveLeftDown = decodePs2MousePacket(0x3a, 246, 251); // right pressed, negative x/y
    assert.equal(moveLeftDown.right, true);
    assert.equal(moveLeftDown.dx, -10);
    assert.equal(moveLeftDown.dy, -5);
  });
});
