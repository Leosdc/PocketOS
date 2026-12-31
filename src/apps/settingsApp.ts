import { LOCALE_LIST, t } from "../i18n/i18n.js";
import { PocketKernel } from "../kernel/kernel.js";
import { THEME_LIST, ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

export class SettingsApp implements WindowApp {
  public readonly appType = "settings";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;
  private selectedThemeIdx: number;
  private status = "Clique em um tema para aplicar ao vivo";

  constructor(kernel: PocketKernel, actions: DesktopActions) {
    this.kernel = kernel;
    this.actions = actions;
    this.selectedThemeIdx = Math.max(
      0,
      THEME_LIST.findIndex((t) => t.id === kernel.config.themeId),
    );
  }

  public getTitle(): string {
    return t(this.kernel.config.locale).settingsTitle;
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });
    const tr = t(this.kernel.config.locale);

    buf.drawText(rect.x + 2, rect.y + 1, tr.settingsHw, {
      fg: theme.accent,
      bg: theme.windowBg,
      bold: true,
    });
    buf.drawText(
      rect.x + 2,
      rect.y + 2,
      `RAM: ${this.kernel.config.ramMB} MB  |  CPU: ${this.kernel.config.cpuCores} vCPUs  |  Host: ${this.kernel.config.hostname}`,
      { fg: theme.windowFg, bg: theme.windowBg },
      rect.w - 4,
    );

    // Language toggle row (localY = 3)
    const isPt = (this.kernel.config.locale ?? "pt-BR") === "pt-BR";
    buf.drawText(rect.x + 2, rect.y + 3, `${tr.settingsLang} `, { fg: theme.accent, bg: theme.windowBg, bold: true });
    buf.drawText(rect.x + 22, rect.y + 3, "[PT-BR]", {
      fg: isPt ? theme.accentFg : theme.windowFg,
      bg: isPt ? theme.accent : theme.surfaceBg,
      bold: isPt,
    });
    buf.drawText(rect.x + 31, rect.y + 3, "[EN-US]", {
      fg: !isPt ? theme.accentFg : theme.windowFg,
      bg: !isPt ? theme.accent : theme.surfaceBg,
      bold: !isPt,
    });

    buf.drawText(rect.x + 2, rect.y + 4, tr.settingsThemes, {
      fg: theme.accent,
      bg: theme.windowBg,
      bold: true,
    });

    THEME_LIST.forEach((t, idx) => {
      const y = rect.y + 5 + idx;
      if (y >= rect.y + rect.h - 3) return;
      const active = t.id === theme.id;
      const selected = idx === this.selectedThemeIdx;
      const bg = selected ? theme.selectionBg : theme.windowBg;
      const fg = selected ? theme.selectionFg : theme.windowFg;
      buf.fillRect({ x: rect.x + 2, y, w: rect.w - 4, h: 1 }, { fg, bg });
      buf.drawText(
        rect.x + 3,
        y,
        `${active ? "[*]" : "[ ]"} ${t.name.padEnd(18)} - ${t.description}`,
        { fg, bg, bold: active },
        rect.w - 6,
      );
    });

    const btnY = rect.y + rect.h - 3;
    buf.drawText(rect.x + 2, btnY, "[Reiniciar BIOS]", {
      fg: theme.accentFg,
      bg: theme.accent,
      bold: true,
    });
    buf.drawText(rect.x + 20, btnY, "[Resetar Disco VFS]", {
      fg: theme.windowFg,
      bg: theme.danger,
      bold: true,
    });

    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, footY, this.status, { fg: theme.mutedFg, bg: theme.surfaceBg }, rect.w - 2);
  }

  public onKey(ev: KeyEvent): void {
    if (ev.name === "up") {
      this.selectedThemeIdx = (this.selectedThemeIdx - 1 + THEME_LIST.length) % THEME_LIST.length;
    } else if (ev.name === "down") {
      this.selectedThemeIdx = (this.selectedThemeIdx + 1) % THEME_LIST.length;
    } else if (ev.name === "enter") {
      const picked = THEME_LIST[this.selectedThemeIdx];
      if (picked) {
        this.actions.setTheme(picked.id);
        this.status = `Tema '${picked.name}' aplicado!`;
      }
    }
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action !== "down" || ev.button !== "left") return;
    if (localY === 3) {
      if (localX >= 22 && localX <= 28) {
        this.kernel.config.locale = LOCALE_LIST[0]!.id;
        this.actions.refreshDesktopIcons();
        this.status = "Idioma alterado para Portugues (Brasil)";
        return;
      }
      if (localX >= 31 && localX <= 37) {
        this.kernel.config.locale = LOCALE_LIST[1]!.id;
        this.actions.refreshDesktopIcons();
        this.status = "Language switched to English (US)";
        return;
      }
    }
    if (localY >= 5 && localY < 5 + THEME_LIST.length) {
      const idx = localY - 5;
      const picked = THEME_LIST[idx];
      if (picked) {
        this.selectedThemeIdx = idx;
        this.actions.setTheme(picked.id);
        this.status = `Tema '${picked.name}' aplicado!`;
      }
      return;
    }

    const btnY = rect.h - 3;
    if (localY === btnY) {
      if (localX >= 2 && localX <= 17) {
        this.actions.rebootToBios();
      } else if (localX >= 20 && localX <= 38) {
        this.kernel.vfs.reset(this.kernel.config.username, this.kernel.config.hostname);
        this.actions.refreshDesktopIcons();
        this.status = "Disco virtual restaurado para o padrao de fabrica!";
      }
    }
  }
}
