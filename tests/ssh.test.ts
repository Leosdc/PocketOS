import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRemoteSystemOutput, posixShellQuote } from "../src/ssh/sshSession.js";

describe("SSH Remote Desktop Driver", () => {
  it("quotes POSIX paths safely against shell injection", () => {
    assert.equal(posixShellQuote("/home/user/my file.txt"), "'/home/user/my file.txt'");
    assert.equal(posixShellQuote("a'; rm -rf /; 'b"), "'a'\\''; rm -rf /; '\\''b'");
    assert.equal(posixShellQuote("$(whoami)`id`"), "'$(whoami)`id`'");
  });

  it("parses remote Linux telemetry (hostname, home, vCPUs, RAM and processes)", () => {
    const sample = [
      "prod-debian-01",
      "---POCKET_SEP---",
      "/home/deploy",
      "---POCKET_SEP---",
      "8",
      "---POCKET_SEP---",
      "Linux 6.1.0-18-amd64",
      "---POCKET_SEP---",
      "               total        used        free\nMem:            8192        2048        6144",
      "---POCKET_SEP---",
      "  PID USER     STAT   RSS %CPU COMMAND\n  412 root     Ss   40960  1.5 nginx\n  801 deploy   Rl  122880  4.2 node",
    ].join("\n");

    const info = parseRemoteSystemOutput(sample, "10.0.0.5", "deploy");
    assert.equal(info.hostname, "prod-debian-01");
    assert.equal(info.homeDir, "/home/deploy");
    assert.equal(info.cpuCores, 8);
    assert.equal(info.ramTotalMB, 8192);
    assert.equal(info.ramUsedMB, 2048);
    assert.equal(info.ramFreeMB, 6144);
    assert.equal(info.processes.length, 2);
    assert.equal(info.processes[0]?.name, "nginx");
    assert.equal(info.processes[1]?.ramMB, 120);
  });
});
