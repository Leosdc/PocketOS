import { detectInitialLocale, LOCALE_LIST, LocaleId, t } from "../i18n/i18n.js";
import { BootConfig } from "../kernel/types.js";
import { getTheme, THEME_LIST, ThemeId } from "../themes/themes.js";
import { InputEvent } from "../tui/input.js";
import { TerminalScreen } from "../tui/screen.js";

const RAM_OPTIONS = [128, 256, 512, 1024, 2048, 4096];
const CPU_OPTIONS = [1, 2, 4, 6, 8, 12, 16];

type FieldId = "locale" | "ram" | "cpu" | "theme" | "hostname" | "username" | "boot";
const FIELDS: FieldId[] = ["locale", "ram", "cpu", "theme", "hostname", "username", "boot"];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runBiosSetup(screen: TerminalScreen, initial?: Partial<BootConfig>): Promise<BootConfig | null> {
  const defaultLoc = initial?.locale ?? detectInitialLocale();
  let localeIdx = Math.max(0, LOCALE_LIST.findIndex((l) => l.id === defaultLoc));
  let ramIdx = Math.max(0, RAM_OPTIONS.indexOf(initial?.ramMB ?? 512));
  let cpuIdx = Math.max(0, CPU_OPTIONS.indexOf(initial?.cpuCores ?? 4));
  let themeIdx = Math.max(0, THEME_LIST.findIndex((t) => t.id === (initial?.themeId ?? "debian")));
  let hostname = initial?.hostname ?? "pocket-debian";
  let username = initial?.username ?? "pocket";

  let focusIdx = 0;
  let mouseX = Math.floor(screen.width / 2);
  let mouseY = Math.floor(screen.height / 2);

  return new Promise<BootConfig | null>((resolve) => {
    const getConfig = (): BootConfig => ({
      locale: (LOCALE_LIST[localeIdx]?.id ?? "pt-BR") as LocaleId,
      ramMB: RAM_OPTIONS[ramIdx] ?? 512,
      cpuCores: CPU_OPTIONS[cpuIdx] ?? 4,
      hostname: hostname.trim() || "pocket-debian",
      username: username.trim() || "pocket",
      themeId: (THEME_LIST[themeIdx]?.id ?? "debian") as ThemeId,
    });

    const getLayout = () => {
      const w = Math.min(74, Math.max(56, screen.width - 6));
      const h = Math.min(25, Math.max(21, screen.height - 3));
      const x = Math.max(1, Math.floor((screen.width - w) / 2));
      const y = Math.max(1, Math.floor((screen.height - h) / 2));
      return { x, y, w, h };
    };

    const render = (): void => {
      const cfg = getConfig();
      const tr = t(cfg.locale);
      const theme = getTheme(cfg.themeId);
      const buf = screen.buffer;
      const { x, y, w, h } = getLayout();

      buf.clear(theme.desktopPatternFg, theme.desktopBg, "·");

      // Shadow
      buf.fillRect({ x: x + 2, y: y + 1, w, h }, { fg: theme.taskbarBg, bg: theme.taskbarBg });
      // Main panel
      buf.fillRect({ x, y, w, h }, { fg: theme.windowFg, bg: theme.windowBg });
      buf.drawBox({ x, y, w, h }, { fg: theme.windowBorderActive, bg: theme.windowBg }, true);

      // Header bar
      buf.fillRect(
        { x: x + 1, y: y + 1, w: w - 2, h: 2 },
        { fg: theme.titleBarActiveFg, bg: theme.titleBarActiveBg, bold: true },
      );
      buf.drawText(
        x + 3,
        y + 1,
        tr.biosTitle,
        { fg: theme.titleBarActiveFg, bg: theme.titleBarActiveBg, bold: true },
        w - 6,
      );
      buf.drawText(
        x + 3,
        y + 2,
        tr.biosSubtitle,
        { fg: theme.titleBarActiveFg, bg: theme.titleBarActiveBg },
        w - 6,
      );

      const rows: { id: FieldId; label: string; value: string; stepper?: boolean }[] = [
        { id: "locale", label: tr.biosLang, value: LOCALE_LIST[localeIdx]?.label ?? "Portugues (Brasil)", stepper: true },
        { id: "ram", label: tr.biosRam, value: `${cfg.ramMB} MB`, stepper: true },
        { id: "cpu", label: tr.biosCpu, value: `${cfg.cpuCores} cores`, stepper: true },
        { id: "theme", label: tr.biosTheme, value: theme.name, stepper: true },
        { id: "hostname", label: tr.biosHost, value: hostname + (FIELDS[focusIdx] === "hostname" ? "▌" : "") },
        { id: "username", label: tr.biosUser, value: username + (FIELDS[focusIdx] === "username" ? "▌" : "") },
      ];

      rows.forEach((row, idx) => {
        const ry = y + 5 + idx * 2;
        const focused = focusIdx === idx;
        const rowBg = focused ? theme.selectionBg : theme.windowBg;
        const rowFg = focused ? theme.selectionFg : theme.windowFg;

        buf.fillRect({ x: x + 2, y: ry, w: w - 4, h: 1 }, { fg: rowFg, bg: rowBg });
        buf.drawText(x + 4, ry, `${focused ? ">" : " "} ${row.label}:`, { fg: rowFg, bg: rowBg, bold: focused });

        const valX = x + 31;
        if (row.stepper) {
          buf.drawText(valX, ry, "[-] ", { fg: theme.accent, bg: rowBg, bold: true });
          buf.drawText(valX + 4, ry, row.value.padEnd(20), { fg: rowFg, bg: rowBg, bold: true }, 20);
          buf.drawText(valX + 25, ry, "[+]", { fg: theme.accent, bg: rowBg, bold: true });
        } else {
          buf.drawText(valX, ry, row.value.padEnd(26), { fg: theme.success, bg: rowBg, bold: focused }, 26);
        }
      });

      // Boot button
      const btnY = y + 18;
      const btnFocused = focusIdx === FIELDS.indexOf("boot");
      const btnLabel = tr.biosBootBtn;
      const btnX = x + Math.floor((w - btnLabel.length) / 2);
      buf.drawText(btnX, btnY, btnLabel, {
        fg: btnFocused ? theme.accentFg : theme.windowFg,
        bg: btnFocused ? theme.accent : theme.surfaceBg,
        bold: true,
      });

      // Footer tips
      buf.drawText(
        x + 3,
        y + h - 2,
        tr.biosFooter,
        { fg: theme.mutedFg, bg: theme.windowBg },
        w - 6,
      );

      // Render mouse cursor on top (strict 1-column glyph)
      buf.setCell(mouseX, mouseY, "^", {
        fg: theme.cursorFg,
        bg: theme.cursorBg,
        bold: true,
      });

      screen.flush();
    };

    const adjustCurrent = (delta: number): void => {
      const field = FIELDS[focusIdx];
      if (field === "locale") {
        localeIdx = (localeIdx + delta + LOCALE_LIST.length) % LOCALE_LIST.length;
      } else if (field === "ram") {
        ramIdx = Math.max(0, Math.min(RAM_OPTIONS.length - 1, ramIdx + delta));
      } else if (field === "cpu") {
        cpuIdx = Math.max(0, Math.min(CPU_OPTIONS.length - 1, cpuIdx + delta));
      } else if (field === "theme") {
        themeIdx = (themeIdx + delta + THEME_LIST.length) % THEME_LIST.length;
      }
    };

    const finish = (result: BootConfig | null): void => {
      unsubEvent();
      unsubResize();
      resolve(result);
    };

    const onEvent = (ev: InputEvent): void => {
      if (ev.type === "mouse") {
        mouseX = ev.x;
        mouseY = ev.y;
        if (ev.action === "down" && ev.button === "left") {
          const { x, y, w } = getLayout();
          // Check rows (6 rows: locale, ram, cpu, theme, hostname, username)
          for (let idx = 0; idx < 6; idx++) {
            const ry = y + 5 + idx * 2;
            if (ev.y === ry && ev.x >= x + 2 && ev.x <= x + w - 3) {
              focusIdx = idx;
              const valX = x + 31;
              if (idx <= 3) {
                if (ev.x >= valX && ev.x <= valX + 2) adjustCurrent(-1);
                else if (ev.x >= valX + 25 && ev.x <= valX + 27) adjustCurrent(1);
              }
            }
          }
          // Check Boot button
          const btnY = y + 18;
          if (ev.y === btnY && ev.x >= x + 10 && ev.x <= x + w - 10) {
            finish(getConfig());
            return;
          }
        }
        render();
        return;
      }

      // Keyboard events
      if (ev.name === "escape" || (ev.ctrl && ev.name === "c")) {
        finish(null);
        return;
      }

      const field = FIELDS[focusIdx];
      if (ev.name === "up") {
        focusIdx = (focusIdx - 1 + FIELDS.length) % FIELDS.length;
      } else if (ev.name === "down" || ev.name === "tab") {
        focusIdx = (focusIdx + 1) % FIELDS.length;
      } else if (ev.name === "left") {
        adjustCurrent(-1);
      } else if (ev.name === "right") {
        adjustCurrent(1);
      } else if (ev.name === "enter") {
        if (field === "boot") {
          finish(getConfig());
          return;
        }
        focusIdx = (focusIdx + 1) % FIELDS.length;
      } else if (field === "hostname" || field === "username") {
        const isHost = field === "hostname";
        if (ev.name === "backspace") {
          if (isHost) hostname = hostname.slice(0, -1);
          else username = username.slice(0, -1);
        } else if (ev.char && /^[a-zA-Z0-9_-]$/.test(ev.char)) {
          if (isHost && hostname.length < 20) hostname += ev.char;
          if (!isHost && username.length < 16) username += ev.char;
        }
      }
      render();
    };

    const unsubEvent = screen.onEvent(onEvent);
    const unsubResize = screen.onResize(() => render());
    render();
  });
}

export async function runBootSequence(screen: TerminalScreen, config: BootConfig): Promise<void> {
  const theme = getTheme(config.themeId);
  const steps = [
    `Initializing PocketKernel 6.8.0-pocket-amd64 (${config.cpuCores} vCPUs)...`,
    `Allocating ${config.ramMB} MiB virtual system memory...`,
    `Mounting PocketVFS root filesystem (/) [rw, relatime]...`,
    `Setting system hostname to '${config.hostname}'...`,
    `Starting systemd-udevd (SGR Mouse & VT100 Input Driver)...`,
    `Loading TrueColor 24-bit theme '${theme.name}'...`,
    `Starting Debian Userland & PocketShell (/bin/bash)...`,
    `Starting PocketWM Compositor Display Manager...`,
    `Logging in user '${config.username}' — Desktop Ready!`,
  ];

  const buf = screen.buffer;
  buf.clear(theme.windowFg, theme.taskbarBg, " ");

  const logo = [
    "  ____            _        _    ___  ____  ",
    " |  _ \\ ___   ___| | _____| |_ / _ \\/ ___| ",
    " | |_) / _ \\ / __| |/ / _ \\ __| | | \\___ \\ ",
    " |  __/ (_) | (__|   <  __/ |_| |_| |___) |",
    " |_|   \\___/ \\___|_|\\_\\___|\\__|\\___/|____/ ",
  ];

  logo.forEach((line, idx) => {
    buf.drawText(3, 1 + idx, line, { fg: theme.accent, bg: theme.taskbarBg, bold: true });
  });
  buf.drawText(
    3,
    7,
    `Debian 12 Mini Standalone | RAM: ${config.ramMB}MB | CPU: ${config.cpuCores} cores | Host: ${config.hostname}`,
    { fg: theme.mutedFg, bg: theme.taskbarBg },
  );
  screen.flush();

  for (let i = 0; i < steps.length; i++) {
    const row = 9 + i;
    buf.drawText(3, row, "[", { fg: theme.mutedFg, bg: theme.taskbarBg });
    buf.drawText(4, row, "  OK  ", { fg: theme.success, bg: theme.taskbarBg, bold: true });
    buf.drawText(10, row, "] ", { fg: theme.mutedFg, bg: theme.taskbarBg });
    buf.drawText(12, row, steps[i]!, { fg: theme.windowFg, bg: theme.taskbarBg }, screen.width - 14);

    // Progress bar
    const barY = Math.min(screen.height - 3, 20);
    const barW = Math.min(50, screen.width - 12);
    const filled = Math.round(((i + 1) / steps.length) * barW);
    buf.drawText(3, barY, "Booting: [", { fg: theme.mutedFg, bg: theme.taskbarBg });
    buf.drawText(13, barY, "█".repeat(filled), { fg: theme.accent, bg: theme.taskbarBg });
    buf.drawText(13 + filled, barY, "░".repeat(Math.max(0, barW - filled)), {
      fg: theme.desktopPatternFg,
      bg: theme.taskbarBg,
    });
    buf.drawText(13 + barW, barY, `] ${Math.round(((i + 1) / steps.length) * 100)}%`, {
      fg: theme.windowFg,
      bg: theme.taskbarBg,
    });

    screen.flush();
    await sleep(110);
  }

  await sleep(220);
}
