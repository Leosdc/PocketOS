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
    assert.equal(shell.execute("sudo apt install cowsay").exitCode, 0);
    const cow = shell.execute("cowsay PocketOS");
    assert.equal(cow.exitCode, 0);
    assert.match(cow.output, /< PocketOS >/);
  });

  it("supports sudo, Linux coreutils, command chaining, scripts and autocomplete", () => {
    const kernel = new PocketKernel({
      ramMB: 512,
      cpuCores: 6,
      hostname: "pocket-debian",
      username: "pocket",
      themeId: "debian",
    });
    const shell = new DebianShell(kernel);

    assert.equal(shell.execute("sudo whoami").output, "root");
    assert.equal(shell.execute("whoami").output, "pocket");
    assert.match(shell.execute("id").output, /uid=1000\(pocket\)/);
    assert.match(shell.execute("df -h").output, /\/dev\/pocket0/);
    assert.match(shell.execute("du -sh /home/pocket").output, /\/home\/pocket/);
    assert.match(shell.execute("lscpu").output, /CPU\(s\):\s+6/);
    assert.match(shell.execute("ip addr").output, /127\.0\.0\.1/);
    assert.match(shell.execute("ping -c 3 localhost").output, /0% packet loss/);
    assert.equal(shell.execute("which sudo").output, "/usr/bin/sudo");

    // Chaining && and ;
    const chain = shell.execute("echo A && echo B; echo C");
    assert.equal(chain.output, "A\nB\nC");

    // chmod + execute script .sh
    assert.equal(shell.execute("chmod +x Projects/hello.sh").exitCode, 0);
    const scriptOut = shell.execute("./Projects/hello.sh");
    assert.equal(scriptOut.exitCode, 0);
    assert.match(scriptOut.output, /Ola do PocketOS!/);

    // sha256sum and base64
    const b64 = shell.execute("echo -n | base64");
    assert.equal(b64.exitCode, 0);
    const hash = shell.execute("sha256sum /etc/hostname");
    assert.equal(hash.exitCode, 0);
    assert.match(hash.output, /^[a-f0-9]{64}\s+/);

    // Tab autocomplete
    assert.equal(shell.autocomplete("cd Doc"), "cd Documents/");
    assert.equal(shell.autocomplete("neof"), "neofetch ");
  });
});
