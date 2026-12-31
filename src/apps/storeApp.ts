import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PocketKernel } from "../kernel/kernel.js";
import { sanitizeTerminalText } from "../net/httpClient.js";
import { posixShellQuote } from "../ssh/sshSession.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

const execFileAsync = promisify(execFile);

export interface StorePackageItem {
  name: string;
  installed: boolean;
  description: string;
}

const VALID_DEB_PKG_RE = /^[a-z0-9][a-z0-9+.-]{0,63}$/;

export function isValidDebianPackageName(name: string): boolean {
  return VALID_DEB_PKG_RE.test(name.trim());
}

const FEATURED_DEBIAN_PACKAGES: StorePackageItem[] = [
  { name: "git", installed: false, description: "Sistema distribuido de controle de versao" },
  { name: "python3", installed: false, description: "Interpretador Python 3" },
  { name: "vim", installed: false, description: "Editor de texto avancado Vi IMproved" },
  { name: "htop", installed: false, description: "Monitor interativo de processos" },
  { name: "btop", installed: false, description: "Monitor moderno de recursos CPU/RAM/Disco" },
  { name: "tmux", installed: false, description: "Multiplexador de terminal" },
  { name: "tree", installed: false, description: "Exibe arvore de diretorios" },
  { name: "neofetch", installed: false, description: "Informacoes do sistema em ASCII" },
  { name: "ncdu", installed: false, description: "Analisador interativo de uso de disco" },
  { name: "curl", installed: false, description: "Ferramenta CLI de transferencia HTTP" },
  { name: "wget", installed: false, description: "Downloader de arquivos web" },
  { name: "mc", installed: false, description: "Midnight Commander (gerenciador de arquivos)" },
  { name: "cowsay", installed: false, description: "Vaca falante configuravel em ASCII" },
  { name: "jq", installed: false, description: "Processador JSON leve em linha de comando" },
];

export class StoreApp implements WindowApp {
  public readonly appType = "store";
  private readonly kernel: PocketKernel;
  private readonly actions: DesktopActions;

  private items: StorePackageItem[] = [];
  private searchQuery = "";
  private editingSearch = false;
  private selectedIdx = 0;
  private scrollOffset = 0;
  private busy = false;
  private status = "Clique em [Instalar]/[Remover] ou digite em Buscar e pressione Enter";

  constructor(kernel: PocketKernel, actions: DesktopActions) {
    this.kernel = kernel;
    this.actions = actions;
    void this.loadCatalog();
  }

  private getMode(): "ssh" | "native" | "standalone" {
    if (this.actions.getSshSession()) return "ssh";
    if (process.platform === "linux" && process.env.POCKETOS_NATIVE === "1") return "native";
    return "standalone";
  }

  public getTitle(): string {
    const mode = this.getMode();
    if (mode === "ssh") return `[SSH] PocketStore (APT) - ${this.actions.getSshSession()!.info.hostname}`;
    if (mode === "native") return "PocketStore (Debian APT Real)";
    return "PocketStore (APT Standalone)";
  }

  private async runSystemApt(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
    const mode = this.getMode();
    if (mode === "ssh") {
      const ssh = this.actions.getSshSession()!;
      const cmd = args.map((a) => posixShellQuote(a)).join(" ");
      return ssh.exec(cmd, 60_000);
    }
    const [bin, ...rest] = args;
    try {
      const { stdout, stderr } = await execFileAsync(bin!, rest, { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 });
      return { stdout: sanitizeTerminalText(stdout), stderr: sanitizeTerminalText(stderr), code: 0 };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string; code?: number };
      return {
        stdout: sanitizeTerminalText(e.stdout ?? ""),
        stderr: sanitizeTerminalText(e.stderr ?? e.message ?? "Erro ao executar APT"),
        code: typeof e.code === "number" ? e.code : 1,
      };
    }
  }

  private async loadCatalog(): Promise<void> {
    const mode = this.getMode();
    if (mode === "standalone") {
      const q = this.searchQuery.trim().toLowerCase();
      this.items = this.kernel
        .listPackages()
        .filter((p) => !q || p.name.includes(q) || p.description.toLowerCase().includes(q))
        .map((p) => ({ name: p.name, installed: p.installed, description: p.description }));
      this.actions.requestRender();
      return;
    }

    this.busy = true;
    this.status = this.searchQuery.trim()
      ? `Buscando '${this.searchQuery.trim()}' no repositorio Debian APT...`
      : "Verificando pacotes instalados via dpkg...";
    this.actions.requestRender();

    try {
      const installedSet = new Set<string>();
      const dpkgRes = await this.runSystemApt(["dpkg-query", "-W", "-f=${Package}\n"]);
      for (const line of dpkgRes.stdout.split("\n")) {
        const pkg = line.trim();
        if (pkg) installedSet.add(pkg);
      }

      const q = this.searchQuery.trim();
      if (q) {
        const searchRes = await this.runSystemApt(["apt-cache", "search", q]);
        const found: StorePackageItem[] = [];
        for (const line of searchRes.stdout.split("\n")) {
          const sep = line.indexOf(" - ");
          if (sep <= 0) continue;
          const name = line.slice(0, sep).trim();
          const desc = line.slice(sep + 3).trim();
          if (isValidDebianPackageName(name)) {
            found.push({ name, installed: installedSet.has(name), description: desc });
          }
          if (found.length >= 60) break;
        }
        this.items = found;
        this.status = `${found.length} pacotes encontrados para '${q}'`;
      } else {
        this.items = FEATURED_DEBIAN_PACKAGES.map((p) => ({
          ...p,
          installed: installedSet.has(p.name),
        }));
        this.status = `Pronto (${mode === "ssh" ? "SSH APT" : "Debian APT Real"}) | Digite na busca para pesquisar todo o Debian`;
      }
    } catch (err) {
      this.status = `Erro APT: ${(err as Error).message}`;
    } finally {
      this.busy = false;
      this.selectedIdx = 0;
      this.scrollOffset = 0;
      this.actions.requestRender();
    }
  }

  private async runUpdate(): Promise<void> {
    if (this.busy) return;
    const mode = this.getMode();
    if (mode === "standalone") {
      this.status = "Listas de pacotes standalone atualizadas!";
      this.actions.requestRender();
      return;
    }
    this.busy = true;
    this.status = "Executando sudo apt-get update...";
    this.actions.requestRender();
    const res = await this.runSystemApt(["sudo", "-n", "apt-get", "update"]);
    this.busy = false;
    this.status =
      res.code === 0
        ? "apt-get update concluido com sucesso!"
        : `apt-get update falhou: ${(res.stderr || res.stdout).split("\n")[0] ?? "erro"}`;
    this.actions.requestRender();
  }

  private async installOrRemove(action: "install" | "remove"): Promise<void> {
    if (this.busy) return;
    const item = this.items[this.selectedIdx];
    if (!item) return;

    if (!isValidDebianPackageName(item.name)) {
      this.status = `Nome de pacote invalido: ${item.name}`;
      return;
    }

    const mode = this.getMode();
    if (mode === "standalone") {
      try {
        if (action === "install") {
          this.kernel.installPackage(item.name);
          this.status = `Pacote '${item.name}' instalado!`;
        } else {
          this.kernel.removePackage(item.name);
          this.status = `Pacote '${item.name}' removido!`;
        }
        await this.loadCatalog();
      } catch (err) {
        this.status = (err as Error).message;
      }
      this.actions.requestRender();
      return;
    }

    this.busy = true;
    this.status = `${action === "install" ? "Instalando" : "Removendo"} ${item.name} via Debian APT...`;
    this.actions.requestRender();

    const res = await this.runSystemApt(["sudo", "-n", "apt-get", action, "-y", item.name]);
    this.busy = false;
    if (res.code === 0) {
      item.installed = action === "install";
      this.status = `Pacote '${item.name}' ${action === "install" ? "instalado" : "removido"} com sucesso!`;
    } else {
      const firstErr = (res.stderr || res.stdout).split("\n").find((l) => l.trim().length > 0) ?? "falha";
      this.status = `Erro APT (${item.name}): ${firstErr}`;
    }
    this.actions.requestRender();
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.windowBg });

    // Row 0: Toolbar
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, rect.y, "[Update]", { fg: theme.accent, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 10, rect.y, "[Instalar]", { fg: theme.success, bg: theme.surfaceBg, bold: true });
    buf.drawText(rect.x + 21, rect.y, "[Remover]", { fg: theme.danger, bg: theme.surfaceBg, bold: true });
    if (this.busy) {
      buf.drawText(rect.x + 32, rect.y, "Processando APT...", { fg: theme.warning, bg: theme.surfaceBg, bold: true });
    }

    // Row 1: Search bar
    const sBg = this.editingSearch ? theme.selectionBg : theme.windowBg;
    const sFg = this.editingSearch ? theme.selectionFg : theme.windowFg;
    buf.fillRect({ x: rect.x, y: rect.y + 1, w: rect.w, h: 1 }, { fg: sFg, bg: sBg });
    buf.drawText(rect.x + 1, rect.y + 1, "Buscar:", { fg: theme.accent, bg: sBg, bold: true });
    buf.drawText(
      rect.x + 9,
      rect.y + 1,
      (this.searchQuery || (this.editingSearch ? "" : "(clique aqui ou aperte / para buscar no APT)")) +
        (this.editingSearch ? "_" : ""),
      { fg: this.searchQuery || this.editingSearch ? sFg : theme.mutedFg, bg: sBg },
      Math.max(1, rect.w - 10),
    );

    // Package list
    const listY = rect.y + 2;
    const listH = Math.max(1, rect.h - 3);
    if (this.selectedIdx >= this.items.length) this.selectedIdx = Math.max(0, this.items.length - 1);
    if (this.selectedIdx < this.scrollOffset) this.scrollOffset = this.selectedIdx;
    if (this.selectedIdx >= this.scrollOffset + listH) this.scrollOffset = this.selectedIdx - listH + 1;

    for (let row = 0; row < listH; row++) {
      const idx = this.scrollOffset + row;
      const item = this.items[idx];
      if (!item) break;
      const selected = idx === this.selectedIdx;
      const bg = selected ? theme.selectionBg : theme.windowBg;
      const fg = selected ? theme.selectionFg : theme.windowFg;
      buf.fillRect({ x: rect.x, y: listY + row, w: rect.w, h: 1 }, { fg, bg });

      const badge = item.installed ? "[OK] " : "[  ] ";
      buf.drawText(rect.x + 1, listY + row, badge, {
        fg: item.installed ? theme.success : theme.mutedFg,
        bg,
        bold: item.installed,
      });
      const text = `${item.name.padEnd(14)} ${item.description}`;
      buf.drawText(rect.x + 6, listY + row, text, { fg, bg, bold: selected }, Math.max(1, rect.w - 7));
    }

    // Footer status
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.surfaceBg });
    buf.drawText(rect.x + 1, footY, this.status, { fg: theme.mutedFg, bg: theme.surfaceBg }, rect.w - 2);
  }

  public onKey(ev: KeyEvent): void {
    if (this.editingSearch) {
      if (ev.name === "escape") {
        this.editingSearch = false;
        return;
      }
      if (ev.name === "enter") {
        this.editingSearch = false;
        void this.loadCatalog();
        return;
      }
      if (ev.name === "backspace") this.searchQuery = this.searchQuery.slice(0, -1);
      else if (ev.char && !ev.ctrl && !ev.alt) this.searchQuery += ev.char;
      return;
    }

    if (ev.char === "/") {
      this.editingSearch = true;
      return;
    }
    if (ev.name === "up") this.selectedIdx = Math.max(0, this.selectedIdx - 1);
    else if (ev.name === "down") this.selectedIdx = Math.min(Math.max(0, this.items.length - 1), this.selectedIdx + 1);
    else if (ev.name === "enter") {
      const item = this.items[this.selectedIdx];
      if (item) void this.installOrRemove(item.installed ? "remove" : "install");
    }
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action === "scroll") {
      const delta = (ev.scrollDelta ?? 0) > 0 ? 1 : -1;
      this.selectedIdx = Math.max(0, Math.min(Math.max(0, this.items.length - 1), this.selectedIdx + delta));
      return;
    }

    if (ev.action === "down" && ev.button === "left") {
      if (localY === 0) {
        if (localX >= 1 && localX <= 8) void this.runUpdate();
        else if (localX >= 10 && localX <= 19) void this.installOrRemove("install");
        else if (localX >= 21 && localX <= 29) void this.installOrRemove("remove");
        return;
      }
      if (localY === 1) {
        this.editingSearch = true;
        return;
      }
      this.editingSearch = false;
      if (localY >= 2 && localY < rect.h - 1) {
        const idx = this.scrollOffset + (localY - 2);
        if (idx >= 0 && idx < this.items.length) this.selectedIdx = idx;
      }
    }
  }
}
