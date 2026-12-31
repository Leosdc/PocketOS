#!/usr/bin/env node
import path from "node:path";
import { runBiosSetup, runBootSequence } from "./boot/boot.js";
import { PocketKernel } from "./kernel/kernel.js";
import { BootConfig } from "./kernel/types.js";
import { TerminalScreen } from "./tui/screen.js";
import { WindowManager } from "./wm/windowManager.js";

async function main(): Promise<void> {
  if (!process.stdout.isTTY || !process.stdin.isTTY) {
    console.error("PocketOS precisa ser executado em um terminal interativo (PowerShell, Windows Terminal, bash, etc.).");
    process.exit(1);
  }

  const screen = new TerminalScreen();
  const cleanup = (): void => {
    screen.stop();
  };

  process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });
  process.on("uncaughtException", (err) => {
    cleanup();
    console.error("PocketOS Kernel Panic:", err);
    process.exit(1);
  });

  screen.start();
  let lastConfig: Partial<BootConfig> = {
    ramMB: 512,
    cpuCores: 4,
    hostname: "pocket-debian",
    username: "pocket",
    themeId: "debian",
  };

  try {
    while (true) {
      const config = await runBiosSetup(screen, lastConfig);
      if (!config) break;

      lastConfig = config;
      await runBootSequence(screen, config);

      const diskPath = path.join(process.cwd(), ".pocketos", "disk.json");
      const kernel = new PocketKernel(config, diskPath);
      const wm = new WindowManager(screen, kernel);
      const reason = await wm.run();

      kernel.vfs.persist();
      if (reason === "shutdown") break;
    }
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  process.stdout.write("\x1b[?1003l\x1b[?1006l\x1b[?25h\x1b[0m\x1b[?1049l");
  console.error("Erro fatal ao iniciar PocketOS:", err);
  process.exit(1);
});
