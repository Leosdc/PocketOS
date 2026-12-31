import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PocketKernel } from "../src/kernel/kernel.js";
import { DebianShell } from "../src/shell/shell.js";

describe("DebianShell", () => {
  it("executes core commands, pipes and redirections", () => {
    const kernel = new PocketKernel({
      ramMB: 512,
      cpuCores: 4,
      hostname: "pocket-debian",
      username: "pocket",
      themeId: "debian",
    });
    const shell = new DebianShell(kernel);

    assert.equal(shell.execute("pwd").output, "/home/pocket");
    assert.equal(shell.execute("whoami").output, "pocket");
    assert.equal(shell.execute("mkdir lab").exitCode, 0);
    assert.equal(shell.execute("cd lab").exitCode, 0);
    assert.equal(shell.execute("pwd").output, "/home/pocket/lab");

    assert.equal(shell.execute('echo "debian pocket os" > info.txt').exitCode, 0);
    assert.equal(shell.execute('echo "linha dois" >> info.txt').exitCode, 0);

    const piped = shell.execute("cat info.txt | grep debian");
    assert.equal(piped.exitCode, 0);
    assert.equal(piped.output, "debian pocket os");

    const free = shell.execute("free");
    assert.match(free.output, /512 MB/);

    const neo = shell.execute("neofetch");
    assert.match(neo.output, /PocketOS 12/);
    assert.match(neo.output, /4 cores/);

    // apt install cowsay unlocks cowsay
    assert.equal(shell.execute("cowsay oi").exitCode, 127);
    assert.equal(shell.execute("apt install cowsay").exitCode, 0);
    const cow = shell.execute("cowsay PocketOS");
    assert.equal(cow.exitCode, 0);
    assert.match(cow.output, /< PocketOS >/);
  });
});
