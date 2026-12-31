import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PocketKernel } from "../src/kernel/kernel.js";

describe("PocketKernel", () => {
  it("respects allocated RAM and CPU cores and enforces OOM", () => {
    const kernel = new PocketKernel({
      ramMB: 128,
      cpuCores: 4,
      hostname: "test-deb",
      username: "leo",
      themeId: "debian",
    });

    const stats = kernel.getStats();
    assert.equal(stats.ramTotalMB, 128);
    assert.equal(stats.cpuCores, 4);
    assert.equal(stats.coreLoads.length, 4);

    const proc = kernel.spawnProcess("demo", "/usr/bin/demo", "leo", 20);
    assert.ok(proc.pid > 0);
    assert.throws(() => kernel.spawnProcess("huge", "/usr/bin/huge", "leo", 500), /Out of Memory/);

    assert.equal(kernel.killProcess(proc.pid), true);
    assert.throws(() => kernel.killProcess(1), /processo critico/);
  });

  it("installs and removes apt packages safely", () => {
    const kernel = new PocketKernel({
      ramMB: 256,
      cpuCores: 2,
      hostname: "test-deb",
      username: "leo",
      themeId: "dracula",
    });

    assert.equal(kernel.getPackage("cowsay")?.installed, false);
    kernel.installPackage("cowsay");
    assert.equal(kernel.getPackage("cowsay")?.installed, true);
    kernel.removePackage("cowsay");
    assert.equal(kernel.getPackage("cowsay")?.installed, false);
    assert.throws(() => kernel.removePackage("bash"), /essencial/);
  });
});
