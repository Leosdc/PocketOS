import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeVfsPath, VirtualFileSystem } from "../src/kernel/vfs.js";

describe("VirtualFileSystem", () => {
  it("normalizes paths safely without escaping root", () => {
    assert.equal(normalizeVfsPath("../../../../etc/passwd", "/home/pocket"), "/etc/passwd");
    assert.equal(normalizeVfsPath("./Documents/../Projects", "/home/pocket"), "/home/pocket/Projects");
    assert.equal(normalizeVfsPath("/../../../", "/"), "/");
  });

  it("seeds Debian FHS tree and supports file CRUD", () => {
    const vfs = new VirtualFileSystem("pocket", "pocket-debian", null);
    assert.equal(vfs.exists("/home/pocket/Desktop/welcome.txt"), true);
    assert.equal(vfs.exists("/etc/os-release"), true);

    vfs.mkdir("/home/pocket/TestDir/Sub", true, "pocket");
    vfs.writeFile("/home/pocket/TestDir/Sub/note.txt", "hello", "pocket");
    assert.equal(vfs.readFile("/home/pocket/TestDir/Sub/note.txt"), "hello");

    vfs.appendFile("/home/pocket/TestDir/Sub/note.txt", " world", "pocket");
    assert.equal(vfs.readFile("/home/pocket/TestDir/Sub/note.txt"), "hello world");

    vfs.copy("/home/pocket/TestDir/Sub/note.txt", "/home/pocket/TestDir/copy.txt", "pocket");
    assert.equal(vfs.readFile("/home/pocket/TestDir/copy.txt"), "hello world");

    vfs.move("/home/pocket/TestDir/copy.txt", "/home/pocket/TestDir/moved.txt", "pocket");
    assert.equal(vfs.exists("/home/pocket/TestDir/copy.txt"), false);
    assert.equal(vfs.exists("/home/pocket/TestDir/moved.txt"), true);

    const found = vfs.find("/home/pocket/TestDir", "moved");
    assert.deepEqual(found, ["/home/pocket/TestDir/moved.txt"]);

    vfs.remove("/home/pocket/TestDir", true);
    assert.equal(vfs.exists("/home/pocket/TestDir"), false);
  });
});
