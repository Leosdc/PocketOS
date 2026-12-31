import { detectDefaultSshKey, SshSession } from "../ssh/sshSession.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

type SshField = "host" | "port" | "username" | "password" | "keyPath";
const FIELD_ORDER: SshField[] = ["host", "port", "username", "password", "keyPath"];

export class SshConnectorApp implements WindowApp {
  public readonly appType = "ssh";
  private readonly actions: DesktopActions;

  private host = "";
  private port = "22";
  private username = "root";
  private password = "";
  private keyPath = "";
  private focusIdx = 0;
  private connecting = false;
  private status = "Preencha os dados do servidor Linux e clique em [Conectar SSH]";

  constructor(actions: DesktopActions, prefill?: { host?: string; username?: string; port?: number }) {
    this.actions = actions;
    if (prefill?.host) this.host = prefill.host;
    if (prefill?.username) this.username = prefill.username;
    if (prefill?.port) this.port = String(prefill.port);
    this.keyPath = detectDefaultSshKey();
  }

  public getTitle(): string {
    const active = this.actions.getSshSession();
    return active ? `SSH Remoto - Conectado (${active.label})` : "SSH Conector (Desktop Remoto)";
  }

  private async doConnect(): Promise<void> {
    if (this.connecting) return;
    if (!this.host.trim() || !this.username.trim()) {
      this.status = "Informe Host/IP e Usuario para conectar.";
      return;
    }

    this.connecting = true;
    this.status = `Conectando em ${this.username}@${this.host}:${this.port} via SSH/SFTP...`;
    this.actions.requestRender();

    try {
      const session = await SshSession.connect({
        host: this.host.trim(),
        port: Number.parseInt(this.port, 10) || 22,
        username: this.username.trim(),
        password: this.password || undefined,
        privateKeyPath: this.keyPath.trim() || undefined,
      });
      // Clear password from UI state immediately after handshake
      this.password = "";
      this.actions.setSshSession(session);
      this.status = `Conectado em ${session.label}! Desktop, Arquivos e Editor agora sao remotos.`;
      this.actions.openFiles(session.info.homeDir);
    } catch (err) {
      this.status = `Falha SSH: ${(err as Error).message}`;
    } finally {
      this.connecting = false;
      this.actions.requestRender();
    }
  }

  private doDisconnect(): void {
    const active = this.actions.getSshSession();
    if (!active) {
      this.status = "Nenhuma sessao SSH ativa.";
      return;
    }
    active.disconnect();
    this.actions.setSshSession(null);
    this.status = "Desconectado. PocketOS retornou ao modo Local.";
    this.actions.requestRender();
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });
    const active = this.actions.getSshSession();

    // Header banner
    const banner = active
      ? `CONECTADO: ${active.label} (${active.info.osName} | ${active.info.cpuCores} vCPU | ${active.info.ramTotalMB}MB)`
      : "Conecte via SSH para transformar o PocketOS na GUI do servidor Linux";
    buf.drawText(
      rect.x + 2,
      rect.y + 1,
      banner,
      { fg: active ? theme.success : theme.accent, bg: theme.windowBg, bold: true },
      rect.w - 4,
    );

    const rows: { id: SshField; label: string; value: string }[] = [
      { id: "host", label: "Host / IP", value: this.host },
      { id: "port", label: "Porta SSH", value: this.port },
      { id: "username", label: "Usuario", value: this.username },
      { id: "password", label: "Senha / Pass", value: "*".repeat(this.password.length) },
      { id: "keyPath", label: "Chave SSH", value: this.keyPath },
    ];

    rows.forEach((row, idx) => {
      const y = rect.y + 3 + idx * 2;
      if (y >= rect.y + rect.h - 4) return;
      const focused = idx === this.focusIdx;
      const bg = focused ? theme.selectionBg : theme.surfaceBg;
      const fg = focused ? theme.selectionFg : theme.windowFg;
      buf.drawText(rect.x + 2, y, row.label.padEnd(13), { fg: theme.mutedFg, bg: theme.windowBg, bold: focused });
      const fieldW = Math.max(16, rect.w - 19);
      buf.fillRect({ x: rect.x + 16, y, w: fieldW, h: 1 }, { fg, bg });
      const shown = (row.value + (focused ? "_" : "")).slice(-fieldW + 1);
      buf.drawText(rect.x + 17, y, shown, { fg, bg, bold: focused }, fieldW - 1);
    });

    // Action buttons
    const btnY = rect.y + rect.h - 3;
    buf.drawText(rect.x + 2, btnY, this.connecting ? "[Conectando...]" : "[ Conectar SSH ]", {
      fg: theme.accentFg,
      bg: this.connecting ? theme.warning : theme.success,
      bold: true,
    });
    buf.drawText(rect.x + 20, btnY, "[ Desconectar ]", {
      fg: theme.windowFg,
      bg: active ? theme.danger : theme.surfaceBg,
      bold: Boolean(active),
    });
    buf.drawText(rect.x + 37, btnY, "[Auto ~/.ssh]", {
      fg: theme.accent,
      bg: theme.surfaceBg,
      bold: true,
    });

    // Status bar
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, footY, this.status, { fg: theme.mutedFg, bg: theme.surfaceBg }, rect.w - 2);
  }

  private getFieldValue(f: SshField): string {
    if (f === "host") return this.host;
    if (f === "port") return this.port;
    if (f === "username") return this.username;
    if (f === "password") return this.password;
    return this.keyPath;
  }

  private setFieldValue(f: SshField, val: string): void {
    if (f === "host") this.host = val;
    else if (f === "port") this.port = val.replace(/[^0-9]/g, "").slice(0, 5);
    else if (f === "username") this.username = val;
    else if (f === "password") this.password = val;
    else this.keyPath = val;
  }

  public onKey(ev: KeyEvent): void {
    if (ev.name === "up") {
      this.focusIdx = (this.focusIdx - 1 + FIELD_ORDER.length) % FIELD_ORDER.length;
      return;
    }
    if (ev.name === "down" || ev.name === "tab") {
      this.focusIdx = (this.focusIdx + 1) % FIELD_ORDER.length;
      return;
    }
    if (ev.name === "enter") {
      if (this.focusIdx === FIELD_ORDER.length - 1 || this.host.trim()) {
        void this.doConnect();
      } else {
        this.focusIdx = (this.focusIdx + 1) % FIELD_ORDER.length;
      }
      return;
    }

    const field = FIELD_ORDER[this.focusIdx]!;
    const curr = this.getFieldValue(field);
    if (ev.name === "backspace") {
      this.setFieldValue(field, curr.slice(0, -1));
    } else if (ev.char && !ev.ctrl && !ev.alt) {
      this.setFieldValue(field, curr + ev.char);
    }
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action !== "down" || ev.button !== "left") return;

    for (let idx = 0; idx < FIELD_ORDER.length; idx++) {
      const fy = 3 + idx * 2;
      if (localY === fy) {
        this.focusIdx = idx;
        return;
      }
    }

    const btnY = rect.h - 3;
    if (localY === btnY) {
      if (localX >= 2 && localX <= 17) {
        void this.doConnect();
      } else if (localX >= 20 && localX <= 34) {
        this.doDisconnect();
      } else if (localX >= 37 && localX <= 49) {
        this.keyPath = detectDefaultSshKey();
        this.status = this.keyPath ? `Chave detectada: ${this.keyPath}` : "Nenhuma chave encontrada em ~/.ssh";
      }
    }
  }
}
