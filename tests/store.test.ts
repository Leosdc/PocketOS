import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isValidDebianPackageName } from "../src/apps/storeApp.js";
import { PocketKernel } from "../src/kernel/kernel.js";
import { DebianShell } from "../src/shell/shell.js";

describe("PocketStore APT & SFTP Shell Integration", () => {
  it("validates Debian package names strictly against command injection", () => {
    assert.equal(isValidDebianPackageName("python3"), true);
    assert.equal(isValidDebianPackageName("g++"), true);
    assert.equal(isValidDebianPackageName("libssl-dev"), true);
    assert.equal(isValidDebianPackageName("htop; rm -rf /"), false);
    assert.equal(isValidDebianPackageName("$(whoami)"), false);
    assert.equal(isValidDebianPackageName("-invalid"), false);
  });

  it("supports store and sftp commands in DebianShell", () => {
    const kernel = new PocketKernel({
      ramMB: 512,
      cpuCores: 4,
      hostname: "pocket",
      username: "pocket",
      themeId: "debian",
    });

    let storeOpened = false;
    let sshTarget = "";
    const shell = new DebianShell(kernel, {
      onOpenStore: () => {
        storeOpened = true;
      },
      onOpenSsh: (prefill) => {
        sshTarget = `${prefill?.username}@${prefill?.host}`;
      },
    });

    assert.equal(shell.execute("store").exitCode, 0);
    assert.equal(storeOpened, true);

    assert.equal(shell.execute("sftp deploy@10.0.0.9").exitCode, 0);
    assert.equal(sshTarget, "deploy@10.0.0.9");
  });
});
