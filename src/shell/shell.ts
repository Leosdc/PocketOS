import crypto from "node:crypto";
import { PocketKernel } from "../kernel/kernel.js";
import { VfsNode } from "../kernel/types.js";
import { normalizeVfsPath } from "../kernel/vfs.js";

export interface ShellHooks {
  onClear?: () => void;
  onExit?: () => void;
  onOpenEditor?: (filePath: string) => void;
  onOpenFiles?: (dirPath: string) => void;
  onOpenBrowser?: (url?: string) => void;
  onOpenStore?: () => void;
  onOpenSsh?: (prefill?: { host?: string; username?: string; port?: number }) => void;
  onOpenSysMon?: () => void;
  onReboot?: () => void;
  onShutdown?: () => void;
  onCurl?: (url: string, headOnly: boolean) => void;
  onWget?: (url: string, destPath: string) => void;
}

export interface ShellResult {
  output: string;
  exitCode: number;
}

interface CommandChainItem {
  cmd: string;
  op: "&&" | "||" | ";" | null;
}

const KNOWN_COMMANDS = [
  "apt", "apt-get", "base64", "basename", "bash", "brave", "browser", "cal", "cat", "cd", "chmod",
  "chown", "clear", "cowsay", "cp", "curl", "date", "df", "diff", "dirname", "dmesg",
  "du", "echo", "edit", "env", "exit", "export", "false", "files", "find",
  "fortune", "free", "grep", "head", "help", "history", "hostname", "htop",
  "id", "ifconfig", "ip", "kill", "ll", "ls", "lsblk", "lscpu", "man",
  "md5sum", "mkdir", "mv", "nano", "neofetch", "ping", "poweroff", "printenv",
  "ps", "pwd", "reboot", "rm", "rmdir", "sed", "seq", "sh", "sha256sum",
  "shutdown", "sort", "sftp", "ssh", "stat", "store", "su", "sudo", "sysmon", "tail", "top", "touch",
  "tree", "true", "uname", "uniq", "unset", "uptime", "wc", "wget", "which", "whoami",
];

function tokenizeArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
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

function splitCommandChain(line: string): CommandChainItem[] {
  const items: CommandChainItem[] = [];
  let curr = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    const next = line[i + 1];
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
    if (ch === "&" && next === "&") {
      if (curr.trim()) items.push({ cmd: curr.trim(), op: "&&" });
      curr = "";
      i++;
      continue;
    }
    if (ch === "|" && next === "|") {
      if (curr.trim()) items.push({ cmd: curr.trim(), op: "||" });
      curr = "";
      i++;
      continue;
    }
    if (ch === ";") {
      if (curr.trim()) items.push({ cmd: curr.trim(), op: ";" });
      curr = "";
      continue;
    }
    curr += ch;
  }
  if (curr.trim()) items.push({ cmd: curr.trim(), op: null });
  return items;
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

function calcNodeSize(node: VfsNode): number {
  if (node.type === "file") return Buffer.byteLength(node.content ?? "", "utf8");
  let sum = 4096;
  for (const child of Object.values(node.children ?? {})) {
    sum += calcNodeSize(child);
  }
  return sum;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

function numericModeToRwx(modeStr: string, isDir: boolean): string | null {
  if (!/^[0-7]{3}$/.test(modeStr)) return null;
  const map = ["---", "--x", "-w-", "-wx", "r--", "r-x", "rw-", "rwx"];
  const prefix = isDir ? "d" : "-";
  return (
    prefix +
    map[Number(modeStr[0])] +
    map[Number(modeStr[1])] +
    map[Number(modeStr[2])]
  );
}

const FORTUNES = [
  "\"Talk is cheap. Show me the code.\" - Linus Torvalds",
  "\"Debian: The Universal Operating System - agora no seu PowerShell!\"",
  "\"Em Unix, tudo e um arquivo - ate este mini sistema operacional.\"",
  "\"Um terminal bem configurado vale mais que mil abas de navegador.\"",
];

export class DebianShell {
  public cwd: string;
  public currentUser: string;
  public readonly history: string[] = [];
  private readonly kernel: PocketKernel;
  private readonly hooks: ShellHooks;
  private readonly env: Record<string, string>;

  constructor(kernel: PocketKernel, hooks: ShellHooks = {}) {
    this.kernel = kernel;
    this.hooks = hooks;
    this.cwd = kernel.homeDir;
    this.currentUser = kernel.config.username;
    this.env = {
      USER: kernel.config.username,
      HOME: kernel.homeDir,
      HOSTNAME: kernel.config.hostname,
      SHELL: "/bin/bash",
      PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      TERM: "xterm-256color",
      LANG: "pt_BR.UTF-8",
    };
  }

  public getPrompt(): string {
    const home = this.kernel.homeDir;
    const displayDir = this.cwd === home
      ? "~"
      : this.cwd.startsWith(`${home}/`)
        ? `~${this.cwd.slice(home.length)}`
        : this.cwd;
    const sigil = this.currentUser === "root" ? "#" : "$";
    return `${this.currentUser}@${this.kernel.config.hostname}:${displayDir}${sigil}`;
  }

  public autocomplete(buffer: string): string {
    const trimmedLeft = buffer.trimStart();
    if (!trimmedLeft) return buffer;
    const parts = buffer.split(" ");
    const last = parts[parts.length - 1] ?? "";

    // Complete command name
    if (parts.length === 1 && !last.includes("/")) {
      const matches = KNOWN_COMMANDS.filter((c) => c.startsWith(last));
      if (matches.length === 1) return `${matches[0]} `;
      return buffer;
    }

    // Complete VFS path
    const slashIdx = last.lastIndexOf("/");
    const dirPart = slashIdx >= 0 ? last.slice(0, slashIdx + 1) : "";
    const prefix = slashIdx >= 0 ? last.slice(slashIdx + 1) : last;
    const searchDir = dirPart ? this.resolvePath(dirPart) : this.cwd;

    try {
      const entries = this.kernel.vfs.listDir(searchDir);
      const matches = entries.filter((e) => e.name.startsWith(prefix));
      if (matches.length === 1) {
        const picked = matches[0]!;
        parts[parts.length - 1] = `${dirPart}${picked.name}${picked.type === "dir" ? "/" : ""}`;
        return parts.join(" ");
      }
    } catch {
      // Ignore invalid dir during completion
    }
    return buffer;
  }

  public execute(rawLine: string, recordHistory = true): ShellResult {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) return { output: "", exitCode: 0 };

    if (recordHistory && this.history[this.history.length - 1] !== trimmed) {
      this.history.push(trimmed);
    }

    const chain = splitCommandChain(trimmed);
    const outputs: string[] = [];
    let lastCode = 0;

    for (let i = 0; i < chain.length; i++) {
      const item = chain[i]!;
      const prevOp = i > 0 ? chain[i - 1]!.op : null;
      if (prevOp === "&&" && lastCode !== 0) continue;
      if (prevOp === "||" && lastCode === 0) continue;

      const res = this.executePipeline(item.cmd);
      if (res.output) outputs.push(res.output);
      lastCode = res.exitCode;
    }

    return { output: outputs.join("\n"), exitCode: lastCode };
  }

  private executePipeline(trimmed: string): ShellResult {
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
          this.kernel.vfs.appendFile(dest, content, this.currentUser);
        } else {
          this.kernel.vfs.writeFile(dest, content, this.currentUser);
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
    this.env.USER = this.currentUser;
    return out.replace(/\$([A-Z_][A-Z0-9_]*)/g, (_, key: string) => this.env[key] ?? "");
  }

  private resolvePath(p: string): string {
    return normalizeVfsPath(this.expandVars(p), this.cwd);
  }

  private executeSingle(segment: string, stdin: string, asRoot = false): ShellResult {
    const rawTokens = tokenizeArgs(segment);
    if (rawTokens.length === 0) return { output: "", exitCode: 0 };

    const cmd = rawTokens[0]!;
    const args = rawTokens.slice(1).map((t) => this.expandVars(t));

    // Handle ./script.sh or /path/script.sh directly
    if (cmd.startsWith("./") || cmd.startsWith("/")) {
      return this.cmdRunScript([cmd]);
    }

    const prevUser = this.currentUser;
    if (asRoot) this.currentUser = "root";

    try {
      switch (cmd) {
        case "sudo":
          return this.cmdSudo(args, stdin);
        case "su":
          return this.cmdSu(args);
        case "help":
          return { output: this.cmdHelp(), exitCode: 0 };
        case "man":
          return this.cmdMan(args);
        case "pwd":
          return { output: this.cwd, exitCode: 0 };
        case "whoami":
          return { output: this.currentUser, exitCode: 0 };
        case "id":
          return this.cmdId();
        case "hostname":
          return { output: this.kernel.config.hostname, exitCode: 0 };
        case "date":
          return { output: new Date().toString(), exitCode: 0 };
        case "cal":
          return { output: this.cmdCal(), exitCode: 0 };
        case "true":
          return { output: "", exitCode: 0 };
        case "false":
          return { output: "", exitCode: 1 };
        case "echo":
          return { output: args.join(" "), exitCode: 0 };
        case "env":
        case "printenv":
          return this.cmdEnv(args);
        case "export":
          return this.cmdExport(args);
        case "unset":
          for (const k of args) delete this.env[k];
          return { output: "", exitCode: 0 };
        case "which":
        case "type":
          return this.cmdWhich(args);
        case "clear":
          this.hooks.onClear?.();
          return { output: "", exitCode: 0 };
        case "exit":
          if (this.currentUser === "root" && !asRoot) {
            this.currentUser = this.kernel.config.username;
            return { output: "exit (retornando para usuario normal)", exitCode: 0 };
          }
          this.hooks.onExit?.();
          return { output: "logout", exitCode: 0 };
        case "reboot":
          this.hooks.onReboot?.();
          return { output: "Reiniciando PocketOS para BIOS...", exitCode: 0 };
        case "shutdown":
        case "poweroff":
          this.hooks.onShutdown?.();
          return { output: "Desligando PocketOS...", exitCode: 0 };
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
        case "rmdir":
          return this.cmdRm(args.filter((a) => !a.startsWith("-")));
        case "touch":
          return this.cmdTouch(args);
        case "rm":
          return this.cmdRm(args);
        case "cp":
          return this.cmdCp(args);
        case "mv":
          return this.cmdMv(args);
        case "stat":
          return this.cmdStat(args);
        case "chmod":
          return this.cmdChmod(args);
        case "chown":
          return this.cmdChown(args);
        case "df":
          return this.cmdDf();
        case "du":
          return this.cmdDu(args);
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
        case "sort":
          return this.cmdSort(args, stdin);
        case "uniq":
          return this.cmdUniq(args, stdin);
        case "sed":
          return this.cmdSed(args, stdin);
        case "diff":
          return this.cmdDiff(args);
        case "seq":
          return this.cmdSeq(args);
        case "basename":
          return { output: (args[0] ?? "").split("/").filter(Boolean).pop() ?? "/", exitCode: 0 };
        case "dirname": {
          const p = (args[0] ?? "").replace(/\/+$/, "");
          const idx = p.lastIndexOf("/");
          return { output: idx <= 0 ? "/" : p.slice(0, idx), exitCode: 0 };
        }
        case "base64":
          return this.cmdBase64(args, stdin);
        case "md5sum":
          return this.cmdHash(args, stdin, "md5");
        case "sha256sum":
          return this.cmdHash(args, stdin, "sha256");
        case "bash":
        case "sh":
          return this.cmdRunScript(args);
        case "uname":
          return this.cmdUname(args);
        case "lscpu":
          return this.cmdLscpu();
        case "lsblk":
          return this.cmdLsblk();
        case "ip":
        case "ifconfig":
          return this.cmdIp();
        case "ping":
          return this.cmdPing(args);
        case "uptime":
          return this.cmdUptime();
        case "free":
          return this.cmdFree();
        case "ps":
        case "top":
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
        case "brave":
        case "browser":
          this.hooks.onOpenBrowser?.(args[0]);
          return { output: `Abrindo PocketBrave${args[0] ? ` em ${args[0]}` : ""}...`, exitCode: 0 };
        case "store":
          this.hooks.onOpenStore?.();
          return { output: "Abrindo PocketStore (APT)...", exitCode: 0 };
        case "sftp":
        case "ssh": {
          let port = 22;
          const pIdx = args.indexOf("-p");
          if (pIdx !== -1 && args[pIdx + 1]) {
            port = Number.parseInt(args[pIdx + 1]!, 10) || 22;
          }
          const target = args.find((a, idx) => !a.startsWith("-") && (pIdx === -1 || idx !== pIdx + 1)) ?? "";
          const [userOrHost, hostPart] = target.includes("@") ? target.split("@") : ["", target];
          const prefill = {
            username: hostPart ? userOrHost : undefined,
            host: hostPart || userOrHost || undefined,
            port,
          };
          this.hooks.onOpenSsh?.(prefill);
          return { output: `Abrindo SSH Conector${prefill.host ? ` (${prefill.host})` : ""}...`, exitCode: 0 };
        }
        case "curl": {
          const headOnly = args.includes("-I") || args.includes("--head");
          const urlArg = args.find((a) => !a.startsWith("-"));
          if (!urlArg) return { output: "curl: uso: curl [-I] <url>", exitCode: 1 };
          if (!this.hooks.onCurl) {
            return { output: `curl: modo offline (execute dentro do Terminal do Desktop)`, exitCode: 1 };
          }
          this.hooks.onCurl(urlArg, headOnly);
          return { output: `[curl] Conectando a ${urlArg}...`, exitCode: 0 };
        }
        case "wget": {
          const urlArg = args.find((a) => !a.startsWith("-"));
          if (!urlArg) return { output: "wget: uso: wget <url>", exitCode: 1 };
          if (!this.hooks.onWget) {
            return { output: `wget: modo offline (execute dentro do Terminal do Desktop)`, exitCode: 1 };
          }
          const cleanName = urlArg.replace(/^https?:\/\//, "").split("/").filter(Boolean).pop() || "index.html";
          const safeName = cleanName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 48) || "download.html";
          const destPath = this.resolvePath(safeName);
          this.hooks.onWget(urlArg, destPath);
          return { output: `[wget] Baixando ${urlArg} -> ${destPath}...`, exitCode: 0 };
        }
        case "sysmon":
        case "htop":
          this.hooks.onOpenSysMon?.();
          return { output: "Abrindo Monitor de Sistema...", exitCode: 0 };
        default:
          return {
            output: `bash: ${cmd}: comando nao encontrado (digite 'help' ou 'man <cmd>')`,
            exitCode: 127,
          };
      }
    } catch (err) {
      return { output: `${cmd}: ${(err as Error).message}`, exitCode: 1 };
    } finally {
      if (asRoot) this.currentUser = prevUser;
    }
  }

  private cmdSudo(args: string[], stdin: string): ShellResult {
    if (args.length === 0) {
      return { output: "uso: sudo <comando> [argumentos] | sudo su", exitCode: 1 };
    }
    if (args[0] === "-i" || args[0] === "su") {
      this.currentUser = "root";
      this.kernel.log(`sudo: sessao root aberta por ${this.kernel.config.username}`);
      return { output: "Sessao root ativada (digite 'exit' para voltar).", exitCode: 0 };
    }
    const subCmd = args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ");
    this.kernel.log(`sudo(${this.kernel.config.username}): ${subCmd}`);
    return this.executeSingle(subCmd, stdin, true);
  }

  private cmdSu(args: string[]): ShellResult {
    const target = args[0] && args[0] !== "-" ? args[0] : "root";
    this.currentUser = target;
    return { output: `Usuario alterado para '${target}'.`, exitCode: 0 };
  }

  private cmdId(): ShellResult {
    if (this.currentUser === "root") {
      return { output: "uid=0(root) gid=0(root) groups=0(root)", exitCode: 0 };
    }
    return {
      output: `uid=1000(${this.currentUser}) gid=1000(${this.currentUser}) groups=1000(${this.currentUser}),27(sudo)`,
      exitCode: 0,
    };
  }

  private cmdHelp(): string {
    return [
      "PocketOS 12 (Debian Mini) - Comandos Linux disponiveis:",
      "  Admin    : sudo, su, id, chmod, chown, env, export, which, reboot, poweroff",
      "  Arquivos : ls, ll, cd, pwd, cat, mkdir, rmdir, touch, rm, cp, mv, stat, find, tree",
      "  Disco/HW : df, du, free, lscpu, lsblk, uname, uptime, ps, top, kill, dmesg",
      "  Rede     : ssh/sftp [user@host], brave [url], curl, wget, ip, ping | store (APT GUI)",
      "  Texto    : echo, grep, head, tail, wc, sort, uniq, sed, diff, base64, md5sum, sha256sum",
      "  Scripts  : bash <arq.sh>, ./script.sh, nano <arq>, cal, seq, man <cmd>",
      "  Pacotes  : apt list | update | upgrade | search | show | install | remove",
      "  Desktop  : neofetch, files, sysmon, clear, history, exit (suporta &&, ||, ;, |, >, >> e Tab)",
    ].join("\n");
  }

  private cmdMan(args: string[]): ShellResult {
    const topic = args[0];
    if (!topic) return { output: "Qual pagina de manual voce deseja? Ex.: man sudo", exitCode: 1 };
    const docs: Record<string, string> = {
      sudo: "sudo(8) - executa um comando como superusuario (root). Ex.: sudo apt install cowsay",
      df: "df(1) - relata o uso de espaco do sistema de arquivos virtual PocketVFS.",
      du: "du(1) - estima o uso de espaco em disco por arquivo/diretorio.",
      apt: "apt(8) - gerenciador de pacotes Debian: apt list | update | upgrade | search | show | install <pkg> | remove <pkg>",
      chmod: "chmod(1) - altera permissoes no VFS. Ex.: chmod 755 hello.sh",
      bash: "bash(1) - interpreta comandos e executa scripts .sh (ex.: ./hello.sh ou bash hello.sh).",
    };
    return {
      output: docs[topic] ?? `${topic}(1) - comando embutido do PocketOS 12. Execute '${topic}' ou 'help'.`,
      exitCode: 0,
    };
  }

  private cmdEnv(args: string[]): ShellResult {
    this.env.PWD = this.cwd;
    this.env.USER = this.currentUser;
    if (args[0]) {
      const v = this.env[args[0]];
      return v !== undefined ? { output: v, exitCode: 0 } : { output: "", exitCode: 1 };
    }
    return {
      output: Object.entries(this.env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n"),
      exitCode: 0,
    };
  }

  private cmdExport(args: string[]): ShellResult {
    for (const arg of args) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        this.env[arg.slice(0, eq)] = arg.slice(eq + 1);
      }
    }
    return { output: "", exitCode: 0 };
  }

  private cmdWhich(args: string[]): ShellResult {
    const target = args[0];
    if (!target) return { output: "", exitCode: 1 };
    if (KNOWN_COMMANDS.includes(target)) {
      return { output: `/usr/bin/${target}`, exitCode: 0 };
    }
    return { output: `${target} not found`, exitCode: 1 };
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
      this.kernel.vfs.mkdir(this.resolvePath(d), recursive, this.currentUser);
    }
    return { output: "", exitCode: 0 };
  }

  private cmdTouch(args: string[]): ShellResult {
    if (args.length === 0) return { output: "touch: falta nome do arquivo", exitCode: 1 };
    for (const f of args) {
      const abs = this.resolvePath(f);
      if (!this.kernel.vfs.exists(abs)) {
        this.kernel.vfs.writeFile(abs, "", this.currentUser);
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
    this.kernel.vfs.copy(this.resolvePath(paths[0]!), this.resolvePath(paths[1]!), this.currentUser);
    return { output: "", exitCode: 0 };
  }

  private cmdMv(args: string[]): ShellResult {
    const paths = args.filter((a) => !a.startsWith("-"));
    if (paths.length < 2) return { output: "mv: uso: mv <origem> <destino>", exitCode: 1 };
    this.kernel.vfs.move(this.resolvePath(paths[0]!), this.resolvePath(paths[1]!), this.currentUser);
    return { output: "", exitCode: 0 };
  }

  private cmdStat(args: string[]): ShellResult {
    const target = args[0] ? this.resolvePath(args[0]) : this.cwd;
    const node = this.kernel.vfs.getNode(target);
    if (!node) return { output: `stat: '${target}': Arquivo ou diretorio inexistente`, exitCode: 1 };
    return {
      output: [
        `  Arquivo: ${target}`,
        `  Tipo: ${node.type === "dir" ? "diretorio" : "arquivo regular"}   Tamanho: ${calcNodeSize(node)} bytes`,
        `  Acesso: (${node.mode})   Dono: ${node.owner}`,
        `  Criado: ${new Date(node.createdAt).toISOString()}`,
        `  Modif.: ${new Date(node.updatedAt).toISOString()}`,
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdChmod(args: string[]): ShellResult {
    if (args.length < 2) return { output: "chmod: uso: chmod <755|+x> <arquivo>", exitCode: 1 };
    const modeArg = args[0]!;
    const target = this.resolvePath(args[1]!);
    const node = this.kernel.vfs.getNode(target);
    if (!node) return { output: `chmod: '${target}' nao encontrado`, exitCode: 1 };
    if (modeArg === "+x") {
      node.mode = node.type === "dir" ? "drwxr-xr-x" : "-rwxr-xr-x";
    } else {
      const converted = numericModeToRwx(modeArg, node.type === "dir");
      if (!converted) return { output: `chmod: modo invalido '${modeArg}' (ex.: 755, 644, +x)`, exitCode: 1 };
      node.mode = converted;
    }
    this.kernel.vfs.persist();
    return { output: "", exitCode: 0 };
  }

  private cmdChown(args: string[]): ShellResult {
    if (args.length < 2) return { output: "chown: uso: chown <dono> <arquivo>", exitCode: 1 };
    const owner = args[0]!.split(":")[0]!;
    const target = this.resolvePath(args[1]!);
    const node = this.kernel.vfs.getNode(target);
    if (!node) return { output: `chown: '${target}' nao encontrado`, exitCode: 1 };
    node.owner = owner;
    this.kernel.vfs.persist();
    return { output: "", exitCode: 0 };
  }

  private cmdDf(): ShellResult {
    const rootNode = this.kernel.vfs.getNode("/")!;
    const usedBytes = calcNodeSize(rootNode);
    const totalMB = 1024;
    const usedKB = Math.max(4, Math.round(usedBytes / 1024));
    const pct = Math.max(1, Math.round((usedKB / (totalMB * 1024)) * 100));
    const s = this.kernel.getStats();
    return {
      output: [
        "Sist. Arq.     Tam.   Usado  Disp.  Uso% Montado em",
        `/dev/pocket0   1.0G   ${formatBytes(usedBytes).padEnd(6)} 1023M   ${String(pct).padStart(2)}% /`,
        `tmpfs         ${String(s.ramTotalMB).padStart(4)}M   ${String(s.ramUsedMB).padStart(4)}M  ${String(s.ramFreeMB).padStart(4)}M   ${String(Math.round((s.ramUsedMB / s.ramTotalMB) * 100)).padStart(2)}% /tmp`,
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdDu(args: string[]): ShellResult {
    const paths = args.filter((a) => !a.startsWith("-"));
    const target = paths[0] ? this.resolvePath(paths[0]) : this.cwd;
    const node = this.kernel.vfs.getNode(target);
    if (!node) return { output: `du: '${target}' nao encontrado`, exitCode: 1 };
    return { output: `${formatBytes(calcNodeSize(node)).padEnd(8)} ${target}`, exitCode: 0 };
  }

  private cmdGrep(args: string[], stdin: string): ShellResult {
    const ignoreCase = args.includes("-i");
    const nonFlags = args.filter((a) => !a.startsWith("-"));
    const pattern = nonFlags[0];
    if (!pattern) return { output: "grep: informe um padrao de busca", exitCode: 1 };
    const sourceText = nonFlags[1] ? this.kernel.vfs.readFile(this.resolvePath(nonFlags[1])) : stdin;
    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    const matched = sourceText.split("\n").filter((line) => (ignoreCase ? line.toLowerCase() : line).includes(needle));
    return { output: matched.join("\n"), exitCode: matched.length > 0 ? 0 : 1 };
  }

  private cmdFind(args: string[]): ShellResult {
    const start = args[0] && !args[0].startsWith("-") ? this.resolvePath(args[0]) : this.cwd;
    const nameIdx = args.indexOf("-name");
    const query = nameIdx !== -1 ? (args[nameIdx + 1] ?? "") : (args[1] ?? "");
    return { output: this.kernel.vfs.find(start, query.replace(/\*/g, "")).join("\n"), exitCode: 0 };
  }

  private cmdHeadTail(args: string[], stdin: string, mode: "head" | "tail"): ShellResult {
    let count = 10;
    const nIdx = args.indexOf("-n");
    if (nIdx !== -1 && args[nIdx + 1]) count = Math.max(1, Number.parseInt(args[nIdx + 1]!, 10) || 10);
    const fileArg = args.find((a, idx) => !a.startsWith("-") && idx !== nIdx + 1);
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const lines = text.split("\n");
    return { output: (mode === "head" ? lines.slice(0, count) : lines.slice(-count)).join("\n"), exitCode: 0 };
  }

  private cmdWc(args: string[], stdin: string): ShellResult {
    const fileArg = args.find((a) => !a.startsWith("-"));
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const lines = text ? text.split("\n").length : 0;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const bytes = Buffer.byteLength(text, "utf8");
    return { output: `${lines} linhas  ${words} palavras  ${bytes} bytes`, exitCode: 0 };
  }

  private cmdSort(args: string[], stdin: string): ShellResult {
    const reverse = args.includes("-r");
    const unique = args.includes("-u");
    const fileArg = args.find((a) => !a.startsWith("-"));
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    let lines = text.split("\n").filter((l) => l.length > 0).sort();
    if (reverse) lines.reverse();
    if (unique) lines = Array.from(new Set(lines));
    return { output: lines.join("\n"), exitCode: 0 };
  }

  private cmdUniq(args: string[], stdin: string): ShellResult {
    const fileArg = args.find((a) => !a.startsWith("-"));
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const out: string[] = [];
    for (const line of text.split("\n")) {
      if (out[out.length - 1] !== line) out.push(line);
    }
    return { output: out.join("\n"), exitCode: 0 };
  }

  private cmdSed(args: string[], stdin: string): ShellResult {
    const expr = args[0];
    if (!expr) return { output: "sed: uso: sed 's/busca/troca/g' [arquivo]", exitCode: 1 };
    const m = expr.match(/^s\/([^/]*)\/([^/]*)\/(g?)$/);
    if (!m) return { output: `sed: expressao nao suportada '${expr}'`, exitCode: 1 };
    const text = args[1] ? this.kernel.vfs.readFile(this.resolvePath(args[1])) : stdin;
    const flags = m[3] === "g" ? "g" : "";
    const replaced = text.replace(new RegExp(m[1]!, flags), m[2]!);
    return { output: replaced, exitCode: 0 };
  }

  private cmdDiff(args: string[]): ShellResult {
    if (args.length < 2) return { output: "diff: uso: diff <arq1> <arq2>", exitCode: 1 };
    const a = this.kernel.vfs.readFile(this.resolvePath(args[0]!)).split("\n");
    const b = this.kernel.vfs.readFile(this.resolvePath(args[1]!)).split("\n");
    const max = Math.max(a.length, b.length);
    const out: string[] = [];
    for (let i = 0; i < max; i++) {
      if (a[i] !== b[i]) {
        if (a[i] !== undefined) out.push(`< L${i + 1}: ${a[i]}`);
        if (b[i] !== undefined) out.push(`> L${i + 1}: ${b[i]}`);
      }
    }
    return { output: out.length > 0 ? out.join("\n") : "Arquivos identicos.", exitCode: out.length > 0 ? 1 : 0 };
  }

  private cmdSeq(args: string[]): ShellResult {
    const nums = args.map((a) => Number.parseInt(a, 10)).filter((n) => !Number.isNaN(n));
    const start = nums.length >= 2 ? nums[0]! : 1;
    const end = nums.length >= 2 ? nums[1]! : (nums[0] ?? 1);
    const out: string[] = [];
    for (let i = start; i <= Math.min(end, start + 200); i++) out.push(String(i));
    return { output: out.join("\n"), exitCode: 0 };
  }

  private cmdBase64(args: string[], stdin: string): ShellResult {
    const decode = args.includes("-d");
    const fileArg = args.find((a) => !a.startsWith("-"));
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const out = decode
      ? Buffer.from(text.trim(), "base64").toString("utf8")
      : Buffer.from(text, "utf8").toString("base64");
    return { output: out, exitCode: 0 };
  }

  private cmdHash(args: string[], stdin: string, algo: "md5" | "sha256"): ShellResult {
    const fileArg = args[0];
    const text = fileArg ? this.kernel.vfs.readFile(this.resolvePath(fileArg)) : stdin;
    const digest = crypto.createHash(algo).update(text, "utf8").digest("hex");
    return { output: `${digest}  ${fileArg ?? "-"}`, exitCode: 0 };
  }

  private cmdCal(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const monthName = now.toLocaleString("pt-BR", { month: "long" });
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const lines = [`    ${monthName} ${year}`, "Do Se Te Qu Qu Se Sa"];
    let row = "   ".repeat(firstDay);
    for (let d = 1; d <= daysInMonth; d++) {
      row += `${String(d).padStart(2)} `;
      if ((firstDay + d) % 7 === 0 || d === daysInMonth) {
        lines.push(row.trimEnd());
        row = "";
      }
    }
    return lines.join("\n");
  }

  private cmdRunScript(args: string[]): ShellResult {
    if (!args[0]) return { output: "bash: informe um arquivo .sh", exitCode: 1 };
    const abs = this.resolvePath(args[0]);
    const content = this.kernel.vfs.readFile(abs);
    const outputs: string[] = [];
    let code = 0;
    for (const line of content.split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const res = this.execute(t, false);
      if (res.output) outputs.push(res.output);
      code = res.exitCode;
    }
    return { output: outputs.join("\n"), exitCode: code };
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

  private cmdLscpu(): ShellResult {
    const c = this.kernel.config;
    return {
      output: [
        "Architecture:          x86_64",
        `CPU(s):                ${c.cpuCores}`,
        "Model name:            PocketOS Virtual Core v1.0",
        "Vendor ID:             PocketSilicon",
        `Thread(s) per core:    1`,
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdLsblk(): ShellResult {
    return {
      output: [
        "NAME      MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS",
        "pocket0   259:0    0    1G  0 disk /",
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdIp(): ShellResult {
    return {
      output: [
        "1: lo: <LOOPBACK,UP> mtu 65536 state UNKNOWN",
        "    inet 127.0.0.1/8 scope host lo",
        "2: eth0: <BROADCAST,MULTICAST,UP> mtu 1500 state UP",
        "    inet 10.0.2.15/24 brd 10.0.2.255 scope global eth0",
      ].join("\n"),
      exitCode: 0,
    };
  }

  private cmdPing(args: string[]): ShellResult {
    const host = args.find((a) => !a.startsWith("-")) ?? "127.0.0.1";
    const ip = host === "localhost" ? "127.0.0.1" : host === "debian.org" ? "151.101.2.132" : "10.0.2.1";
    return {
      output: [
        `PING ${host} (${ip}) 56(84) bytes of data.`,
        `64 bytes from ${ip}: icmp_seq=1 ttl=64 time=0.42 ms`,
        `64 bytes from ${ip}: icmp_seq=2 ttl=64 time=0.39 ms`,
        `64 bytes from ${ip}: icmp_seq=3 ttl=64 time=0.45 ms`,
        `--- ${host} ping statistics ---`,
        `3 packets transmitted, 3 received, 0% packet loss`,
      ].join("\n"),
      exitCode: 0,
    };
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
    const pid = Number.parseInt(args.find((a) => !a.startsWith("-")) ?? "", 10);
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
      "       _,met$$$$$gg.          " + `${this.currentUser}@${c.hostname}`,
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
        (p) => `${p.name.padEnd(10)} ${p.installed ? "[OK] " : "[--] "} ${p.description.slice(0, 42)}`,
      );
      return { output: lines.join("\n"), exitCode: 0 };
    }
    if (sub === "update") {
      return {
        output: [
          "Hit:1 https://deb.pocketos.local/debian bookworm InRelease",
          "Lendo listas de pacotes... Pronto",
          "Todos os pacotes estao atualizados.",
        ].join("\n"),
        exitCode: 0,
      };
    }
    if (sub === "upgrade") {
      return { output: "0 atualizados, 0 novos instalados, 0 a remover.", exitCode: 0 };
    }
    if (sub === "search") {
      const q = (args[1] ?? "").toLowerCase();
      const hits = this.kernel
        .listPackages()
        .filter((p) => p.name.includes(q) || p.description.toLowerCase().includes(q))
        .map((p) => `${p.name}/${p.version} - ${p.description}`);
      return { output: hits.join("\n") || "Nenhum pacote encontrado.", exitCode: 0 };
    }
    if (sub === "show") {
      const pkg = args[1] ? this.kernel.getPackage(args[1]) : undefined;
      if (!pkg) return { output: `E: Pacote '${args[1] ?? ""}' nao encontrado`, exitCode: 1 };
      return {
        output: [
          `Package: ${pkg.name}`,
          `Version: ${pkg.version}`,
          `Installed-Size: ${pkg.sizeKB} kB`,
          `Status: ${pkg.installed ? "installed" : "available"}`,
          `Description: ${pkg.description}`,
        ].join("\n"),
        exitCode: 0,
      };
    }
    if (sub === "install") {
      const names = args.slice(1).filter((a) => !a.startsWith("-"));
      if (names.length === 0) return { output: "apt install: informe o nome do pacote", exitCode: 1 };
      const lines = ["Lendo listas de pacotes... Pronto"];
      for (const name of names) {
        const pkg = this.kernel.installPackage(name);
        this.kernel.log(`apt installed ${pkg.name} (${pkg.version})`);
        lines.push(`Instalado ${pkg.name} (${pkg.version}) [${pkg.sizeKB} kB]`);
      }
      return { output: lines.join("\n"), exitCode: 0 };
    }
    if (sub === "remove") {
      const name = args[1];
      if (!name) return { output: "apt remove: informe o nome do pacote", exitCode: 1 };
      const pkg = this.kernel.removePackage(name);
      return { output: `Pacote '${pkg.name}' removido com sucesso.`, exitCode: 0 };
    }
    return { output: "Uso: apt [list | update | upgrade | search | show | install <pkg> | remove <pkg>]", exitCode: 1 };
  }

  private cmdTree(args: string[]): ShellResult {
    const pkg = this.kernel.getPackage("tree");
    if (!pkg?.installed) {
      return { output: "Comando 'tree' nao instalado. Execute: sudo apt install tree", exitCode: 127 };
    }
    const target = args[0] ? this.resolvePath(args[0]) : this.cwd;
    const lines: string[] = [target];
    const walk = (dirPath: string, prefix: string): void => {
      const items = this.kernel.vfs.listDir(dirPath);
      items.forEach((item, idx) => {
        const isLast = idx === items.length - 1;
        lines.push(`${prefix}${isLast ? "`-- " : "|-- "}${item.name}${item.type === "dir" ? "/" : ""}`);
        if (item.type === "dir") {
          const nextPath = dirPath === "/" ? `/${item.name}` : `${dirPath}/${item.name}`;
          walk(nextPath, `${prefix}${isLast ? "    " : "|   "}`);
        }
      });
    };
    walk(target, "");
    return { output: lines.join("\n"), exitCode: 0 };
  }

  private cmdCowsay(args: string[], stdin: string): ShellResult {
    const pkg = this.kernel.getPackage("cowsay");
    if (!pkg?.installed) {
      return { output: "Comando 'cowsay' nao instalado. Execute: sudo apt install cowsay", exitCode: 127 };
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
      return { output: "Comando 'fortune' nao instalado. Execute: sudo apt install fortune", exitCode: 127 };
    }
    const pick = FORTUNES[Math.floor(Math.random() * FORTUNES.length)]!;
    return { output: pick, exitCode: 0 };
  }

  private cmdNano(args: string[]): ShellResult {
    const file = args[0] ? this.resolvePath(args[0]) : `${this.cwd}/untitled.txt`;
    if (!this.kernel.vfs.exists(file)) {
      this.kernel.vfs.writeFile(file, "", this.currentUser);
    }
    this.hooks.onOpenEditor?.(file);
    return { output: `Abrindo ${file} no Editor...`, exitCode: 0 };
  }
}
