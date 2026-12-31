import { PocketKernel } from "../kernel/kernel.js";
import { normalizeVfsPath } from "../kernel/vfs.js";

export interface ShellHooks {
  onClear?: () => void;
  onExit?: () => void;
  onOpenEditor?: (filePath: string) => void;
  onOpenFiles?: (dirPath: string) => void;
  onOpenSysMon?: () => void;
}

export interface ShellResult {
  output: string;
  exitCode: number;
}

function tokenizeArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === " " || ch === "\t") {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function splitPipes(line: string): string[] {
  const segments: string[] = [];
  let curr = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      curr += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      curr += ch;
      continue;
    }
    if (ch === "|") {
      segments.push(curr.trim());
      curr = "";
      continue;
    }
    curr += ch;
  }
  if (curr.trim().length > 0) segments.push(curr.trim());
  return segments;
}

const FORTUNES = [
  "\"Talk is cheap. Show me the code.\" — Linus Torvalds",
  "\"Debian: The Universal Operating System — agora no seu PowerShell!\"",
  "\"Em Unix, tudo e um arquivo — ate este mini sistema operacional.\"",
  "\"Um terminal bem configurado vale mais que mil abas de navegador.\"",
];

export class DebianShell {
  public cwd: string;
  public readonly history: string[] = [];
  private readonly kernel: PocketKernel;
  private readonly hooks: ShellHooks;
  private readonly env: Record<string, string>;

  constructor(kernel: PocketKernel, hooks: ShellHooks = {}) {
    this.kernel = kernel;
    this.hooks = hooks;
    this.cwd = kernel.homeDir;
    this.env = {
      USER: kernel.config.username,
      HOME: kernel.homeDir,
      HOSTNAME: kernel.config.hostname,
      SHELL: "/bin/bash",
      TERM: "xterm-256color",
    };
  }

  public getPrompt(): string {
    const home = this.kernel.homeDir;
    const displayDir = this.cwd === home
      ? "~"
      : this.cwd.startsWith(`${home}/`)
        ? `~${this.cwd.slice(home.length)}`
        : this.cwd;
    return `${this.kernel.config.username}@${this.kernel.config.hostname}:${displayDir}$`;
  }

  public execute(rawLine: string): ShellResult {
    const trimmed = rawLine.trim();
    if (!trimmed) return { output: "", exitCode: 0 };

    if (this.history[this.history.length - 1] !== trimmed) {
      this.history.push(trimmed);
    }

    // Handle output redirection (> or >>) at end of pipeline
    let redirectMode: "overwrite" | "append" | null = null;
    let redirectTarget = "";
    let pipelineStr = trimmed;

    const appendIdx = trimmed.lastIndexOf(">>");
    const overwriteIdx = trimmed.lastIndexOf(">");

    if (appendIdx !== -1) {
      redirectMode = "append";
      pipelineStr = trimmed.slice(0, appendIdx).trim();
      redirectTarget = trimmed.slice(appendIdx + 2).trim();
    } else if (overwriteIdx !== -1) {
      redirectMode = "overwrite";
      pipelineStr = trimmed.slice(0, overwriteIdx).trim();
      redirectTarget = trimmed.slice(overwriteIdx + 1).trim();
    }

    const segments = splitPipes(pipelineStr);
    let stdin = "";
    let lastCode = 0;

    for (const seg of segments) {
      const res = this.executeSingle(seg, stdin);
      stdin = res.output;
      lastCode = res.exitCode;
      if (lastCode !== 0) break;
    }

    if (redirectMode && redirectTarget && lastCode === 0) {
      try {
        const dest = this.resolvePath(redirectTarget);
        const content = stdin.endsWith("\n") ? stdin : `${stdin}\n`;
        if (redirectMode === "append") {
          this.kernel.vfs.appendFile(dest, content, this.kernel.config.username);
        } else {
          this.kernel.vfs.writeFile(dest, content, this.kernel.config.username);
        }
        return { output: "", exitCode: 0 };
      } catch (err) {
        return { output: `bash: ${redirectTarget}: ${(err as Error).message}`, exitCode: 1 };
      }
    }

    return { output: stdin, exitCode: lastCode };
  }

  private expandVars(token: string): string {
    let out = token;
    if (out === "~" || out.startsWith("~/")) {
      out = this.kernel.homeDir + out.slice(1);
    }
    this.env.PWD = this.cwd;
    return out.replace(/\$([A-Z_][A-Z0-9_]*)/g, (_, key: string) => this.env[key] ?? "");
  }

  private resolvePath(p: string): string {
    return normalizeVfsPath(this.expandVars(p), this.cwd);
  }

  private executeSingle(segment: string, stdin: string): ShellResult {
    const rawTokens = tokenizeArgs(segment);
    if (rawTokens.length === 0) return { output: "", exitCode: 0 };

    const cmd = rawTokens[0]!;
    const args = rawTokens.slice(1).map((t) => this.expandVars(t));

    try {
      switch (cmd) {
        case "help":
          return { output: this.cmdHelp(), exitCode: 0 };
        case "pwd":
          return { output: this.cwd, exitCode: 0 };
        case "whoami":
          return { output: this.kernel.config.username, exitCode: 0 };
        case "hostname":
          return { output: this.kernel.config.hostname, exitCode: 0 };
        case "date":
          return { output: new Date().toString(), exitCode: 0 };
        case "echo":
          return { output: args.join(" "), exitCode: 0 };
        case "clear":
          this.hooks.onClear?.();
          return { output: "", exitCode: 0 };
        case "exit":
          this.hooks.onExit?.();
          return { output: "logout", exitCode: 0 };
        case "history":
          return {
            output: this.history.map((h, idx) => `${String(idx + 1).padStart(4)}  ${h}`).join("\n"),
            exitCode: 0,
          };
        case "cd":
          return this.cmdCd(args);
        case "ls":
          return this.cmdLs(args, false);
        case "ll":
          return this.cmdLs(args, true);
        case "cat":
          return this.cmdCat(args, stdin);
        case "mkdir":
          return this.cmdMkdir(args);
        case "touch":
          return this.cmdTouch(args);
        case "rm":
          return this.cmdRm(args);
        case "cp":
          return this.cmdCp(args);
        case "mv":
          return this.cmdMv(args);
        case "grep":
          return this.cmdGrep(args, stdin);
        case "find":
          return this.cmdFind(args);
        case "head":
          return this.cmdHeadTail(args, stdin, "head");
        case "tail":
          return this.cmdHeadTail(args, stdin, "tail");
        case "wc":
          return this.cmdWc(args, stdin);
        case "uname":
          return this.cmdUname(args);
        case "uptime":
          return this.cmdUptime();
        case "free":
          return this.cmdFree();
        case "ps":
          return this.cmdPs();
        case "kill":
          return this.cmdKill(args);
        case "neofetch":
          return { output: this.cmdNeofetch(), exitCode: 0 };
        case "dmesg":
          return { output: this.kernel.vfs.readFile("/var/log/syslog"), exitCode: 0 };
        case "apt":
        case "apt-get":
          return this.cmdApt(args);
        case "tree":
          return this.cmdTree(args);
        case "cowsay":
          return this.cmdCowsay(args, stdin);
        case "fortune":
          return this.cmdFortune();
        case "nano":
        case "edit":
          return this.cmdNano(args);
        case "files":
          this.hooks.onOpenFiles?.(args[0] ? this.resolvePath(args[0]) : this.cwd);
          return { output: "Abrindo Gerenciador de Arquivos...", exitCode: 0 };
        case "sysmon":
        case "htop":
          this.hooks.onOpenSysMon?.();
          return { output: "Abrindo Monitor de Sistema...", exitCode: 0 };
        default:
          return {
            output: `bash: ${cmd}: comando nao encontrado (digite 'help' ou 'apt list')`,
            exitCode: 127,
          };
      }
    } catch (err) {
      return { output: `${cmd}: ${(err as Error).message}`, exitCode: 1 };
    }
  }

  private cmdHelp(): string {
    return [
      "PocketOS 12 (Debian Mini) — Comandos disponiveis:",
      "  Arquivos : ls, ll, cd, pwd, cat, mkdir, touch, rm, cp, mv, find, tree",
      "  Texto    : echo, grep, head, tail, wc, nano <arquivo>",
      "  Sistema  : ps, kill <pid>, free, uptime, uname, whoami, hostname, date, dmesg",
      "  Pacotes  : apt list | apt update | apt install <pkg> | apt remove <pkg>",
      "  Desktop  : neofetch, files [dir], sysmon, clear, history, exit",
      "  Shell    : suporta pipes (|) e redirecionamento (> e >>)",
    ].join("\n");
  }

  private cmdCd(args: string[]): ShellResult {
    const target = args[0] ? this.resolvePath(args[0]) : this.kernel.homeDir;
    const node = this.kernel.vfs.getNode(target);
    if (!node) return { output: `bash: cd: ${target}: Arquivo ou diretorio inexistente`, exitCode: 1 };
    if (node.type !== "dir") return { output: `bash: cd: ${target}: Nao e um diretorio`, exitCode: 1 };
    this.cwd = target;
    return { output: "", exitCode: 0 };
  }

  private cmdLs(args: string[], forceLong: boolean): ShellResult {
    const flags = args.filter((a) => a.startsWith("-")).join("");
    const paths = args.filter((a) => !a.startsWith("-"));
    const longFmt = forceLong || flags.includes("l");
    const target = paths[0] ? this.resolvePath(paths[0]) : this.cwd;
    const entries = this.kernel.vfs.listDir(target);

    if (entries.length === 0) return { output: "", exitCode: 0 };

    if (longFmt) {
      const lines = entries.map((e) => {
        const size = e.type === "file" ? (e.content?.length ?? 0) : Object.keys(e.children ?? {}).length;
        const suffix = e.type === "dir" ? "/" : "";
        return `${e.mode}  ${e.owner.padEnd(8)} ${String(size).padStart(6)}  ${e.name}${suffix}`;
      });
      return { output: lines.join("\n"), exitCode: 0 };
    }

    return {
      output: entries.map((e) => (e.type === "dir" ? `${e.name}/` : e.name)).join("  "),
      exitCode: 0,
    };
  }

  private cmdCat(args: string[], stdin: string): ShellResult {
    if (args.length === 0) return { output: stdin, exitCode: 0 };
    const contents = args.map((a) => this.kernel.vfs.readFile(this.resolvePath(a)));
    return { output: contents.join("\n"), exitCode: 0 };
  }

  private cmdMkdir(args: string[]): ShellResult {
    const recursive = args.includes("-p");
    const dirs = args.filter((a) => !a.startsWith("-"));
    if (dirs.length === 0) return { output: "mkdir: falta operando", exitCode: 1 };
    for (const d of dirs) {
      this.kernel.vfs.mkdir(this.resolvePath(d), recursive, this.kernel.config.username);
    }
    return { output: "", exitCode: 0 };
  }

  private cmdTouch(args: string[]): ShellResult {
    if (args.length === 0) return { output: "touch: falta nome do arquivo", exitCode: 1 };
    for (const f of args) {
      const abs = this.resolvePath(f);
      if (!this.kernel.vfs.exists(abs)) {
        this.kernel.vfs.writeFile(abs, "", this.kernel.config.username);
      }
    }
    return { output: "", exitCode: 0 };
  }

  private cmdRm(args: string[]): ShellResult {
    const recursive = args.some((a) => a.startsWith("-") && a.includes("r"));
    const targets = args.filter((a) => !a.startsWith("-"));
    if (targets.length === 0) return { output: "rm: falta operando", exitCode: 1 };
    for (const t of targets) {
      this.kernel.vfs.remove(this.resolvePath(t), recursive);
    }
    return { output: "", exitCode: 0 };
  }

  private cmdCp(args: string[]): ShellResult {
    const paths = args.filter((a) => !a.startsWith("-"));
    if (paths.length < 2) return { output: "cp: uso: cp <origem> <destino>", exitCode: 1 };
    this.kernel.vfs.copy(this.resolvePath(paths[0]!), this.resolvePath(paths[1]!), this.kernel.config.username);
    return { output: "", exitCode: 0 };
  }

  private cmdMv(args: string[]): ShellResult {
    const paths = args.filter((a) => !a.startsWith("-"));
    if (paths.length < 2) return { output: "mv: uso: mv <origem> <destino>", exitCode: 1 };
    this.kernel.vfs.move(this.resolvePath(paths[0]!), this.resolvePath(paths[1]!), this.kernel.config.username);
    return { output: "", exitCode: 0 };
  }

  private cmdGrep(args: string[], stdin: string): ShellResult {
    const ignoreCase = args.includes("-i");
    const nonFlags = args.filter((a) => !a.startsWith("-"));
    const pattern = nonFlags[0];
    if (!pattern) return { output: "grep: informe um padrao de busca", exitCode: 1 };

    const sourceText = nonFlags[1]
      ? this.kernel.vfs.readFile(this.resolvePath(nonFlags[1]))
      : stdin;

    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    const matched = sourceText.split("\n").filter((line) => {
      const hay = ignoreCase ? line.toLowerCase() : line;
      return hay.includes(needle);
    });
    return { output: matched.join("\n"), exitCode: matched.length > 0 ? 0 : 1 };
  }

  private cmdFind(args: string[]): ShellResult {
    const start = args[0] && !args[0].startsWith("-") ? this.resolvePath(args[0]) : this.cwd;
    const nameIdx = args.indexOf("-name");
    const query = nameIdx !== -1 ? (args[nameIdx + 1] ?? "") : (args[1] ?? "");
    const results = this.kernel.vfs.find(start, query.replace(/\*/g, ""));
    return { output: results.join("\n"), exitCode: 0 };
  }

  private cmdHeadTail(args: string[], stdin: string, mode: "head" | "tail"): ShellResult {
    let count = 10;
    const nIdx = args.indexOf("-n");
    if (nIdx !== -1 && args[nIdx + 1]) {
      count = Math.max(1, Number.parseInt(args[nIdx + 1]!, 10) || 10);
    }
    const fileArg = args.find((a, idx) => !a.startsWith("-") && idx !== nIdx + 1);
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const lines = text.split("\n");
    const sliced = mode === "head" ? lines.slice(0, count) : lines.slice(-count);
    return { output: sliced.join("\n"), exitCode: 0 };
  }

  private cmdWc(args: string[], stdin: string): ShellResult {
    const fileArg = args.find((a) => !a.startsWith("-"));
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const lines = text ? text.split("\n").length : 0;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const bytes = Buffer.byteLength(text, "utf8");
    return { output: `${lines} linhas  ${words} palavras  ${bytes} bytes`, exitCode: 0 };
  }

  private cmdUname(args: string[]): ShellResult {
    if (args.includes("-a")) {
      return {
        output: `Linux ${this.kernel.config.hostname} 6.8.0-pocket-amd64 #1 SMP PREEMPT_DYNAMIC Debian 12 PocketOS x86_64 GNU/Linux`,
        exitCode: 0,
      };
    }
    return { output: "Linux", exitCode: 0 };
  }

  private cmdUptime(): ShellResult {
    const s = this.kernel.getStats();
    const mins = Math.floor(s.uptimeSeconds / 60);
    const secs = s.uptimeSeconds % 60;
    return {
      output: `up ${mins}m ${secs}s,  1 user,  load average: ${(s.avgCpuPct / 100).toFixed(2)}`,
      exitCode: 0,
    };
  }

  private cmdFree(): ShellResult {
    const s = this.kernel.getStats();
    return {
      output: [
        "               total        used        free",
        `Mem:      ${String(s.ramTotalMB).padStart(7)} MB  ${String(s.ramUsedMB).padStart(7)} MB  ${String(s.ramFreeMB).padStart(7)} MB`,
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdPs(): ShellResult {
    const header = "  PID USER      STAT   RAM    CPU%  COMMAND";
    const rows = this.kernel.listProcesses().map(
      (p) =>
        `${String(p.pid).padStart(5)} ${p.user.padEnd(9)} ${p.state.padEnd(4)} ${`${p.ramMB}M`.padStart(5)}  ${p.cpuPct.toFixed(1).padStart(5)}%  ${p.command}`,
    );
    return { output: [header, ...rows].join("\n"), exitCode: 0 };
  }

  private cmdKill(args: string[]): ShellResult {
    const pid = Number.parseInt(args[0] ?? "", 10);
    if (Number.isNaN(pid)) return { output: "kill: uso: kill <pid>", exitCode: 1 };
    const ok = this.kernel.killProcess(pid);
    return ok
      ? { output: `Processo ${pid} encerrado.`, exitCode: 0 }
      : { output: `kill: (${pid}) - Processo nao encontrado`, exitCode: 1 };
  }

  private cmdNeofetch(): string {
    const s = this.kernel.getStats();
    const c = this.kernel.config;
    return [
      "       _,met$$$$$gg.          " + `${c.username}@${c.hostname}`,
      "    ,g$$$$$$$$$$$$$$$P.       " + "-------------------------",
      "  ,g$$P\"     \"\"\"Y$$.\".        " + "OS: PocketOS 12 (Debian Mini)",
      " ,$$P'              `$$$.     " + "Kernel: 6.8.0-pocket-amd64",
      "',$$P       ,ggs.     `$$b:   " + `Uptime: ${Math.floor(s.uptimeSeconds / 60)}m ${s.uptimeSeconds % 60}s`,
      "`d$$'     ,$P\"'   .    $$$    " + "WM: PocketWM (VT100 + SGR Mouse)",
      " $$P      d$'     ,    $$P    " + `Theme: ${c.themeId}`,
      " $$:      $$.   -    ,d$$'    " + `CPU: Pocket vCPU (${c.cpuCores} cores)`,
      " $$;      Y$b._   _,d$P'      " + `Memory: ${s.ramUsedMB}MiB / ${s.ramTotalMB}MiB`,
      " Y$$.    `.`\"Y$$$$P\"'         " + `Processes: ${s.processCount}`,
    ].join("\n");
  }

  private cmdApt(args: string[]): ShellResult {
    const sub = args[0];
    if (!sub || sub === "list") {
      const lines = this.kernel.listPackages().map(
        (p) => `${p.name.padEnd(12)} ${p.version.padEnd(12)} ${p.installed ? "[instalado]" : "[disponivel]"}  ${p.description}`,
      );
      return { output: lines.join("\n"), exitCode: 0 };
    }
    if (sub === "update") {
      return {
        output: [
          "Hit:1 https://deb.pocketos.local/debian bookworm InRelease",
          "Lendo listas de pacotes... Pronto",
          "Todos os repositorios estao atualizados.",
        ].join("\n"),
        exitCode: 0,
      };
    }
    if (sub === "install") {
      const name = args[1];
      if (!name) return { output: "apt install: informe o nome do pacote", exitCode: 1 };
      const pkg = this.kernel.installPackage(name);
      this.kernel.log(`apt installed ${pkg.name} (${pkg.version})`);
      return {
        output: [
          `Lendo listas de pacotes... Pronto`,
          `Baixando ${pkg.name} (${pkg.version}) [${pkg.sizeKB} kB]...`,
          `Desempacotando ${pkg.name}...`,
          `Configurando ${pkg.name} (${pkg.version}) ... Pronto!`,
        ].join("\n"),
        exitCode: 0,
      };
    }
    if (sub === "remove") {
      const name = args[1];
      if (!name) return { output: "apt remove: informe o nome do pacote", exitCode: 1 };
      const pkg = this.kernel.removePackage(name);
      return { output: `Pacote '${pkg.name}' removido com sucesso.`, exitCode: 0 };
    }
    return { output: "Uso: apt [list | update | install <pkg> | remove <pkg>]", exitCode: 1 };
  }

  private cmdTree(args: string[]): ShellResult {
    const pkg = this.kernel.getPackage("tree");
    if (!pkg?.installed) {
      return { output: "Comando 'tree' nao instalado. Execute: apt install tree", exitCode: 127 };
    }
    const target = args[0] ? this.resolvePath(args[0]) : this.cwd;
    const lines: string[] = [target];
    const walk = (dirPath: string, prefix: string): void => {
      const items = this.kernel.vfs.listDir(dirPath);
      items.forEach((item, idx) => {
        const isLast = idx === items.length - 1;
        lines.push(`${prefix}${isLast ? "└── " : "├── "}${item.name}${item.type === "dir" ? "/" : ""}`);
        if (item.type === "dir") {
          const nextPath = dirPath === "/" ? `/${item.name}` : `${dirPath}/${item.name}`;
          walk(nextPath, `${prefix}${isLast ? "    " : "│   "}`);
        }
      });
    };
    walk(target, "");
    return { output: lines.join("\n"), exitCode: 0 };
  }

  private cmdCowsay(args: string[], stdin: string): ShellResult {
    const pkg = this.kernel.getPackage("cowsay");
    if (!pkg?.installed) {
      return { output: "Comando 'cowsay' nao instalado. Execute: apt install cowsay", exitCode: 127 };
    }
    const msg = args.length > 0 ? args.join(" ") : (stdin.trim() || "Muuu! PocketOS!");
    const bar = "-".repeat(msg.length + 2);
    return {
      output: [
        ` ${bar}`,
        `< ${msg} >`,
        ` ${bar}`,
        "        \\   ^__^",
        "         \\  (oo)\\_______",
        "            (__)\\       )\\/\\",
        "                ||----w |",
        "                ||     ||",
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdFortune(): ShellResult {
    const pkg = this.kernel.getPackage("fortune");
    if (!pkg?.installed) {
      return { output: "Comando 'fortune' nao instalado. Execute: apt install fortune", exitCode: 127 };
    }
    const pick = FORTUNES[Math.floor(Math.random() * FORTUNES.length)]!;
    return { output: pick, exitCode: 0 };
  }

  private cmdNano(args: string[]): ShellResult {
    const file = args[0] ? this.resolvePath(args[0]) : `${this.cwd}/untitled.txt`;
    if (!this.kernel.vfs.exists(file)) {
      this.kernel.vfs.writeFile(file, "", this.kernel.config.username);
    }
    this.hooks.onOpenEditor?.(file);
    return { output: `Abrindo ${file} no Editor...`, exitCode: 0 };
  }
}
