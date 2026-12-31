import { AptPackage, BootConfig, KernelStats, ProcessInfo } from "./types.js";
import { VirtualFileSystem } from "./vfs.js";

const DEFAULT_PACKAGES: AptPackage[] = [
  { name: "bash", version: "5.2.15-2", sizeKB: 1420, description: "GNU Bourne Again SHell", installed: true },
  { name: "coreutils", version: "9.1-1", sizeKB: 2890, description: "GNU core utilities (ls, cp, mv, rm)", installed: true },
  { name: "nano", version: "7.2-1", sizeKB: 680, description: "Editor de texto amigavel no terminal", installed: true },
  { name: "neofetch", version: "7.1.0-4", sizeKB: 310, description: "Informacoes do sistema em ASCII art", installed: true },
  { name: "htop", version: "3.2.2-2", sizeKB: 540, description: "Monitor interativo de processos", installed: false },
  { name: "tree", version: "2.1.0-1", sizeKB: 120, description: "Exibe arvore de diretorios", installed: false },
  { name: "cowsay", version: "3.03+dfsg2", sizeKB: 95, description: "Vaca falante configuravel em ASCII", installed: false },
  { name: "fortune", version: "1.99.1-7", sizeKB: 210, description: "Citacoes aleatorias no terminal", installed: false },
  { name: "git", version: "2.39.2-1", sizeKB: 6400, description: "Sistema distribuido de controle de versao", installed: false },
  { name: "python3", version: "3.11.2-1", sizeKB: 12800, description: "Interpretador Python 3", installed: false },
];

export class PocketKernel {
  public readonly config: BootConfig;
  public readonly vfs: VirtualFileSystem;
  public readonly bootTime: number;
  private nextPid = 1;
  private processes = new Map<number, ProcessInfo>();
  private packages = new Map<string, AptPackage>();
  private coreLoads: number[];

  constructor(config: BootConfig, diskPath: string | null = null) {
    this.config = { ...config };
    this.bootTime = Date.now();
    this.vfs = new VirtualFileSystem(config.username, config.hostname, diskPath);
    this.coreLoads = Array.from({ length: config.cpuCores }, () => 4);

    for (const pkg of DEFAULT_PACKAGES) {
      this.packages.set(pkg.name, { ...pkg });
    }

    this.spawnProcess("systemd", "/sbin/init", "root", 24, true);
    this.spawnProcess("pocket-kerneld", "[kworker/pocket]", "root", 18, true);
    this.spawnProcess("pocket-wm", "/usr/bin/pocket-wm --truecolor", config.username, 36, true);
  }

  public get homeDir(): string {
    return `/home/${this.config.username}`;
  }

  public spawnProcess(
    name: string,
    command: string,
    user = this.config.username,
    ramMB = 16,
    isProtected = false,
  ): ProcessInfo {
    const used = this.getUsedRamMB();
    if (used + ramMB > this.config.ramMB) {
      throw new Error(
        `Out of Memory (OOM): precisa de ${ramMB}MB, livre ${Math.max(0, this.config.ramMB - used)}MB de ${this.config.ramMB}MB.`,
      );
    }

    const proc: ProcessInfo = {
      pid: this.nextPid++,
      name,
      command,
      user,
      ramMB,
      cpuPct: Number((Math.random() * 4 + 0.5).toFixed(1)),
      state: "R",
      startedAt: Date.now(),
      protected: isProtected,
    };
    this.processes.set(proc.pid, proc);
    return proc;
  }

  public killProcess(pid: number): boolean {
    const proc = this.processes.get(pid);
    if (!proc) return false;
    if (proc.protected) {
      throw new Error(`Permissao negada: processo critico do sistema (PID ${pid} - ${proc.name}).`);
    }
    this.processes.delete(pid);
    return true;
  }

  public listProcesses(): ProcessInfo[] {
    return Array.from(this.processes.values()).sort((a, b) => a.pid - b.pid);
  }

  public getUsedRamMB(): number {
    let sum = 0;
    for (const p of this.processes.values()) {
      sum += p.ramMB;
    }
    return sum;
  }

  public tick(): void {
    let totalCpu = 0;
    for (const proc of this.processes.values()) {
      const base = proc.protected ? 1.2 : 3.5;
      const jitter = (Math.random() - 0.45) * 3.0;
      proc.cpuPct = Number(Math.max(0.1, Math.min(45, base + jitter)).toFixed(1));
      totalCpu += proc.cpuPct;
    }

    const perCoreBase = totalCpu / Math.max(1, this.config.cpuCores);
    this.coreLoads = this.coreLoads.map((prev) => {
      const target = perCoreBase + Math.random() * 12;
      const smooth = prev * 0.6 + target * 0.4;
      return Math.max(2, Math.min(99, Math.round(smooth)));
    });
  }

  public getStats(): KernelStats {
    const ramUsedMB = this.getUsedRamMB();
    const avgCpuPct =
      this.coreLoads.reduce((acc, v) => acc + v, 0) / Math.max(1, this.coreLoads.length);

    return {
      ramTotalMB: this.config.ramMB,
      ramUsedMB,
      ramFreeMB: Math.max(0, this.config.ramMB - ramUsedMB),
      cpuCores: this.config.cpuCores,
      coreLoads: [...this.coreLoads],
      avgCpuPct: Number(avgCpuPct.toFixed(1)),
      uptimeSeconds: Math.floor((Date.now() - this.bootTime) / 1000),
      processCount: this.processes.size,
    };
  }

  public listPackages(): AptPackage[] {
    return Array.from(this.packages.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  public getPackage(name: string): AptPackage | undefined {
    return this.packages.get(name);
  }

  public installPackage(name: string): AptPackage {
    const pkg = this.packages.get(name);
    if (!pkg) throw new Error(`E: Impossivel localizar o pacote ${name}`);
    pkg.installed = true;
    return pkg;
  }

  public removePackage(name: string): AptPackage {
    const pkg = this.packages.get(name);
    if (!pkg) throw new Error(`E: Pacote ${name} nao encontrado`);
    if (name === "bash" || name === "coreutils") {
      throw new Error(`E: Pacote essencial '${name}' nao pode ser removido.`);
    }
    pkg.installed = false;
    return pkg;
  }

  public log(message: string): void {
    const stamp = new Date().toISOString().slice(11, 19);
    try {
      this.vfs.appendFile("/var/log/syslog", `[${stamp}] ${message}\n`, "root");
    } catch {
      // Ignore logging error if /var/log was removed
    }
  }
}
