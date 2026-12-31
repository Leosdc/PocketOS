import { PocketKernel } from "../kernel/kernel.js";
import { ProcessInfo } from "../kernel/types.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

function makeBar(pct: number, width: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * width);
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
}

export class SystemMonitorApp implements WindowApp {
  public readonly appType = "sysmon";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;
  private selectedIdx = 0;
  private tickCount = 0;
  private message = "Selecione um processo e pressione Del ou clique em [Encerrar PID]";

  constructor(kernel: PocketKernel, actions: DesktopActions) {
    this.kernel = kernel;
    this.actions = actions;
  }

  public getTitle(): string {
    const ssh = this.actions.getSshSession();
    return ssh ? `[SSH] Monitor - ${ssh.info.hostname}` : "Monitor de Sistema (SysMon)";
  }

  public onTick(): void {
    const ssh = this.actions.getSshSession();
    if (!ssh || !ssh.isConnected) return;
    this.tickCount++;
    if (this.tickCount % 4 === 0) {
      void ssh.refreshSystemInfo().then(() => this.actions.requestRender()).catch(() => undefined);
    }
  }

  private getSnapshot(): {
    ramUsedMB: number;
    ramTotalMB: number;
    cpuCores: number;
    coreLoads: number[];
    procs: ProcessInfo[];
  } {
    const ssh = this.actions.getSshSession();
    if (ssh && ssh.isConnected) {
      const info = ssh.info;
      return {
        ramUsedMB: info.ramUsedMB,
        ramTotalMB: info.ramTotalMB,
        cpuCores: info.cpuCores,
        coreLoads: Array.from({ length: Math.min(8, info.cpuCores) }, () => Math.round(info.avgCpuPct)),
        procs: info.processes,
      };
    }
    const stats = this.kernel.getStats();
    return {
      ramUsedMB: stats.ramUsedMB,
      ramTotalMB: stats.ramTotalMB,
      cpuCores: stats.cpuCores,
      coreLoads: stats.coreLoads,
      procs: this.kernel.listProcesses(),
    };
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });
    const snap = this.getSnapshot();
    const procs = snap.procs;
    if (this.selectedIdx >= procs.length) this.selectedIdx = Math.max(0, procs.length - 1);

    let y = rect.y;
    const barW = Math.max(10, Math.min(28, rect.w - 30));

    // RAM bar
    const ramPct = Math.round((snap.ramUsedMB / Math.max(1, snap.ramTotalMB)) * 100);
    buf.drawText(rect.x + 1, y, "RAM ", { fg: theme.accent, bg: theme.windowBg, bold: true });
    buf.drawText(rect.x + 5, y, `[${makeBar(ramPct, barW)}]`, {
      fg: ramPct > 80 ? theme.danger : theme.success,
      bg: theme.windowBg,
    });
    buf.drawText(
      rect.x + 8 + barW,
      y,
      `${snap.ramUsedMB}/${snap.ramTotalMB} MB (${ramPct}%)`,
      { fg: theme.windowFg, bg: theme.windowBg },
      rect.w - (9 + barW),
    );
    y++;

    const perRow = snap.coreLoads.length > 4 ? 2 : 1;
    const coreBarW = perRow === 2 ? Math.max(6, Math.floor((rect.w - 28) / 2)) : barW;
    for (let i = 0; i < snap.coreLoads.length && y < rect.y + 6; i += perRow) {
      for (let col = 0; col < perRow && i + col < snap.coreLoads.length; col++) {
        const coreIdx = i + col;
        const load = snap.coreLoads[coreIdx] ?? 0;
        const ox = rect.x + 1 + col * Math.floor(rect.w / 2);
        buf.drawText(ox, y, `CPU${coreIdx}`, { fg: theme.accent, bg: theme.windowBg, bold: true });
        buf.drawText(ox + 4, y, `[${makeBar(load, coreBarW)}]`, {
          fg: load > 75 ? theme.warning : theme.accent,
          bg: theme.windowBg,
        });
        buf.drawText(ox + 7 + coreBarW, y, `${String(load).padStart(2)}%`, { fg: theme.windowFg, bg: theme.windowBg });
      }
      y++;
    }

    y++;
    buf.fillRect({ x: rect.x, y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, y, "PID   USER      RAM    CPU%   PROCESSO", {
      fg: theme.mutedFg,
      bg: theme.surfaceBg,
      bold: true,
    });
    buf.drawText(rect.x + rect.w - 16, y, "[Encerrar PID]", {
      fg: theme.danger,
      bg: theme.surfaceBg,
      bold: true,
    });
    y++;

    const listStartY = y;
    const maxRows = Math.max(1, rect.y + rect.h - 1 - listStartY);
    for (let i = 0; i < maxRows && i < procs.length; i++) {
      const p = procs[i]!;
      const selected = i === this.selectedIdx;
      const bg = selected ? theme.selectionBg : theme.windowBg;
      const fg = selected ? theme.selectionFg : theme.windowFg;
      buf.fillRect({ x: rect.x, y: listStartY + i, w: rect.w, h: 1 }, { fg, bg });
      const row = `${String(p.pid).padEnd(5)} ${p.user.padEnd(9)} ${`${p.ramMB}M`.padEnd(6)} ${p.cpuPct.toFixed(1).padStart(4)}%  ${p.name}`;
      buf.drawText(rect.x + 1, listStartY + i, row, { fg, bg, bold: selected }, rect.w - 2);
    }

    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, footY, this.message, { fg: theme.mutedFg, bg: theme.surfaceBg }, rect.w - 2);
  }

  private killSelected(): void {
    const snap = this.getSnapshot();
    const p = snap.procs[this.selectedIdx];
    if (!p) return;
    const ssh = this.actions.getSshSession();
    if (ssh && ssh.isConnected) {
      void ssh
        .killProcess(p.pid)
        .then(() => {
          this.message = `PID remoto ${p.pid} (${p.name}) encerrado.`;
          return ssh.refreshSystemInfo();
        })
        .catch((err: Error) => {
          this.message = err.message;
        })
        .finally(() => this.actions.requestRender());
      return;
    }

    try {
      this.kernel.killProcess(p.pid);
      this.message = `Processo ${p.pid} (${p.name}) encerrado.`;
    } catch (err) {
      this.message = (err as Error).message;
    }
  }

  public onKey(ev: KeyEvent): void {
    const procs = this.getSnapshot().procs;
    if (ev.name === "up") this.selectedIdx = Math.max(0, this.selectedIdx - 1);
    else if (ev.name === "down") this.selectedIdx = Math.min(Math.max(0, procs.length - 1), this.selectedIdx + 1);
    else if (ev.name === "delete" || ev.name === "k") this.killSelected();
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action !== "down" || ev.button !== "left") return;
    const snap = this.getSnapshot();
    const cpuRows = Math.min(5, Math.ceil(snap.coreLoads.length / (snap.coreLoads.length > 4 ? 2 : 1)));
    const actionBarY = 1 + cpuRows + 1;

    if (localY === actionBarY && localX >= rect.w - 16) {
      this.killSelected();
      return;
    }

    const listStart = actionBarY + 1;
    if (localY >= listStart && localY < rect.h - 1) {
      const idx = localY - listStart;
      if (idx < snap.procs.length) this.selectedIdx = idx;
    }
  }
}
