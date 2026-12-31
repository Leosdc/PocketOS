import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client, SFTPWrapper } from "ssh2";
import { ProcessInfo } from "../kernel/types.js";
import { sanitizeTerminalText } from "../net/httpClient.js";

export interface SshConnectParams {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKeyPath?: string;
}

export interface RemoteFileEntry {
  name: string;
  type: "dir" | "file";
  size: number;
  mode: string;
  fullPath: string;
}

export interface RemoteExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

export interface RemoteSystemInfo {
  hostname: string;
  homeDir: string;
  osName: string;
  cpuCores: number;
  ramTotalMB: number;
  ramUsedMB: number;
  ramFreeMB: number;
  avgCpuPct: number;
  processes: ProcessInfo[];
}

const MAX_EDIT_FILE_BYTES = 1024 * 1024; // 1 MB fail-safe for TUI editor

export function posixShellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function detectDefaultSshKey(): string {
  const sshDir = path.join(os.homedir(), ".ssh");
  for (const name of ["id_ed25519", "id_rsa", "id_ecdsa"]) {
    const candidate = path.join(sshDir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return "";
}

function joinRemotePath(dir: string, name: string): string {
  if (dir === "/") return `/${name}`;
  return `${dir.replace(/\/+$/, "")}/${name}`;
}

export function parseRemoteSystemOutput(raw: string, fallbackHost: string, fallbackUser: string): RemoteSystemInfo {
  const sections = raw.split("---POCKET_SEP---");
  const hostname = (sections[0] ?? "").trim() || fallbackHost;
  const homeDir = (sections[1] ?? "").trim() || `/home/${fallbackUser}`;
  const cpuCores = Math.max(1, Number.parseInt((sections[2] ?? "1").trim(), 10) || 1);
  const osName = (sections[3] ?? "Linux").trim() || "Linux";

  let ramTotalMB = 1024;
  let ramUsedMB = 256;
  let ramFreeMB = 768;
  const freeLines = (sections[4] ?? "").split("\n");
  for (const line of freeLines) {
    if (/^Mem:/i.test(line.trim())) {
      const cols = line.trim().split(/\s+/);
      ramTotalMB = Math.max(1, Number.parseInt(cols[1] ?? "1024", 10) || 1024);
      ramUsedMB = Math.max(0, Number.parseInt(cols[2] ?? "256", 10) || 256);
      ramFreeMB = Math.max(0, ramTotalMB - ramUsedMB);
      break;
    }
  }

  const processes: ProcessInfo[] = [];
  let cpuSum = 0;
  const psLines = (sections[5] ?? "").split("\n").slice(1);
  for (const line of psLines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 6) continue;
    const pid = Number.parseInt(cols[0] ?? "0", 10);
    if (!pid) continue;
    const user = cols[1] ?? fallbackUser;
    const statChar = (cols[2] ?? "S")[0];
    const state: "R" | "S" | "Z" = statChar === "R" ? "R" : statChar === "Z" ? "Z" : "S";
    const rssKB = Number.parseInt(cols[3] ?? "0", 10) || 0;
    const cpuPct = Number.parseFloat(cols[4] ?? "0") || 0;
    const name = cols.slice(5).join(" ");
    cpuSum += cpuPct;
    processes.push({
      pid,
      user,
      state,
      ramMB: Math.max(1, Math.round(rssKB / 1024)),
      cpuPct: Number(cpuPct.toFixed(1)),
      name,
      command: name,
      startedAt: Date.now(),
    });
  }

  return {
    hostname,
    homeDir,
    osName,
    cpuCores,
    ramTotalMB,
    ramUsedMB,
    ramFreeMB,
    avgCpuPct: Number(Math.min(100, cpuSum / cpuCores).toFixed(1)),
    processes,
  };
}

export interface EmbeddedPtyHandle {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
}

export class SshSession {
  public readonly host: string;
  public readonly port: number;
  public readonly username: string;
  public info: RemoteSystemInfo;

  private client: Client;
  private sftp: SFTPWrapper | null = null;
  private connected = false;

  private constructor(params: SshConnectParams, client: Client, sftp: SFTPWrapper) {
    this.host = params.host;
    this.port = params.port;
    this.username = params.username;
    this.client = client;
    this.sftp = sftp;
    this.connected = true;
    this.info = {
      hostname: params.host,
      homeDir: params.username === "root" ? "/root" : `/home/${params.username}`,
      osName: "Linux",
      cpuCores: 1,
      ramTotalMB: 1024,
      ramUsedMB: 0,
      ramFreeMB: 1024,
      avgCpuPct: 0,
      processes: [],
    };
  }

  public get label(): string {
    return `${this.username}@${this.host}`;
  }

  public get isConnected(): boolean {
    return this.connected;
  }

  public static async connect(params: SshConnectParams): Promise<SshSession> {
    const client = new Client();
    let privateKey: Buffer | undefined;
    if (params.privateKeyPath && params.privateKeyPath.trim()) {
      const keyPath = params.privateKeyPath.trim();
      if (!fs.existsSync(keyPath)) {
        throw new Error(`Chave privada nao encontrada: ${keyPath}`);
      }
      privateKey = fs.readFileSync(keyPath);
    }

    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.end();
        reject(new Error("Timeout ao conectar via SSH (12s)."));
      }, 12_000);

      client
        .on("ready", () => {
          client.sftp((err, sftpStream) => {
            clearTimeout(timer);
            if (err) {
              client.end();
              reject(new Error(`SSH conectado, mas SFTP falhou: ${err.message}`));
              return;
            }
            resolve(sftpStream);
          });
        })
        .on("error", (err) => {
          clearTimeout(timer);
          reject(new Error(err.message));
        })
        .connect({
          host: params.host.trim(),
          port: params.port || 22,
          username: params.username.trim(),
          password: params.password || undefined,
          privateKey,
          passphrase: privateKey && params.password ? params.password : undefined,
          readyTimeout: 12_000,
        });
    });

    const session = new SshSession(params, client, sftp);
    client.on("close", () => {
      session.connected = false;
    });
    await session.refreshSystemInfo().catch(() => undefined);
    return session;
  }

  public disconnect(): void {
    this.connected = false;
    try {
      this.sftp?.end();
    } catch {
      // Ignore SFTP close error
    }
    try {
      this.client.end();
    } catch {
      // Ignore SSH close error
    }
    this.sftp = null;
  }

  public exec(command: string, timeoutMs = 15_000): Promise<RemoteExecResult> {
    if (!this.connected) return Promise.reject(new Error("Sessao SSH desconectada."));

    return new Promise<RemoteExecResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Timeout executando comando remoto."));
      }, timeoutMs);

      this.client.exec(command, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          reject(err);
          return;
        }
        let stdout = "";
        let stderr = "";
        stream
          .on("data", (chunk: Buffer) => {
            if (stdout.length < 256_000) stdout += chunk.toString("utf8");
          })
          .stderr.on("data", (chunk: Buffer) => {
            if (stderr.length < 64_000) stderr += chunk.toString("utf8");
          });
        stream.on("close", (code: number | null) => {
          clearTimeout(timer);
          resolve({
            stdout: sanitizeTerminalText(stdout),
            stderr: sanitizeTerminalText(stderr),
            code: code ?? 0,
          });
        });
      });
    });
  }

  public async listDir(remotePath: string): Promise<RemoteFileEntry[]> {
    if (!this.connected || !this.sftp) throw new Error("Sessao SSH desconectada.");
    const list = await new Promise<RemoteFileEntry[]>((resolve, reject) => {
      this.sftp!.readdir(remotePath, (err, entries) => {
        if (err) {
          reject(new Error(err.message));
          return;
        }
        const mapped: RemoteFileEntry[] = entries
          .filter((e) => e.filename !== "." && e.filename !== "..")
          .map((e) => {
            const isDir = e.longname.startsWith("d");
            const entryType: "dir" | "file" = isDir ? "dir" : "file";
            return {
              name: e.filename,
              type: entryType,
              size: e.attrs.size ?? 0,
              mode: e.longname.split(/\s+/)[0] ?? (isDir ? "drwxr-xr-x" : "-rw-r--r--"),
              fullPath: joinRemotePath(remotePath, e.filename),
            };
          })
          .sort((a, b) => {
            if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
            return a.name.localeCompare(b.name);
          });
        resolve(mapped);
      });
    });
    return list;
  }

  public async readFile(remotePath: string): Promise<string> {
    if (!this.connected || !this.sftp) throw new Error("Sessao SSH desconectada.");
    return new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const stream = this.sftp!.createReadStream(remotePath);
      stream.on("data", (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > MAX_EDIT_FILE_BYTES) {
          stream.destroy();
          reject(new Error("Arquivo excede 1 MB (limite do editor TUI)."));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("error", (err: Error) => reject(new Error(err.message)));
      stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
  }

  public async writeFile(remotePath: string, content: string): Promise<void> {
    if (!this.connected || !this.sftp) throw new Error("Sessao SSH desconectada.");
    return new Promise<void>((resolve, reject) => {
      const stream = this.sftp!.createWriteStream(remotePath);
      stream.on("error", (err: Error) => reject(new Error(err.message)));
      stream.on("close", () => resolve());
      stream.end(Buffer.from(content, "utf8"));
    });
  }

  public async sftpDownloadToHost(remotePath: string, localHostPath: string): Promise<void> {
    if (!this.connected || !this.sftp) throw new Error("Sessao SFTP desconectada.");
    return new Promise<void>((resolve, reject) => {
      this.sftp!.fastGet(remotePath, localHostPath, (err) => {
        if (err) reject(new Error(err.message));
        else resolve();
      });
    });
  }

  public async sftpUploadFromHost(localHostPath: string, remotePath: string): Promise<void> {
    if (!this.connected || !this.sftp) throw new Error("Sessao SFTP desconectada.");
    return new Promise<void>((resolve, reject) => {
      this.sftp!.fastPut(localHostPath, remotePath, (err) => {
        if (err) reject(new Error(err.message));
        else resolve();
      });
    });
  }

  public async mkdir(remotePath: string): Promise<void> {
    if (!this.connected || !this.sftp) throw new Error("Sessao SSH desconectada.");
    return new Promise<void>((resolve, reject) => {
      this.sftp!.mkdir(remotePath, (err) => {
        if (err) reject(new Error(err.message));
        else resolve();
      });
    });
  }

  public async remove(remotePath: string): Promise<void> {
    if (remotePath.trim() === "/") throw new Error("Bloqueado: nao e possivel remover /.");
    const res = await this.exec(`rm -rf -- ${posixShellQuote(remotePath)}`);
    if (res.code !== 0) throw new Error(res.stderr.trim() || "Falha ao remover item remoto.");
  }

  public async copy(srcPath: string, destPath: string): Promise<void> {
    const res = await this.exec(`cp -r -- ${posixShellQuote(srcPath)} ${posixShellQuote(destPath)}`);
    if (res.code !== 0) throw new Error(res.stderr.trim() || "Falha ao copiar item remoto.");
  }

  public async move(srcPath: string, destPath: string): Promise<void> {
    const res = await this.exec(`mv -- ${posixShellQuote(srcPath)} ${posixShellQuote(destPath)}`);
    if (res.code !== 0) throw new Error(res.stderr.trim() || "Falha ao mover item remoto.");
  }

  public openEmbeddedPty(
    command: string,
    cols: number,
    rows: number,
    onData: (chunk: string) => void,
    onClose: (code: number) => void,
  ): Promise<EmbeddedPtyHandle> {
    if (!this.connected) return Promise.reject(new Error("Sessao SSH desconectada."));

    return new Promise<EmbeddedPtyHandle>((resolve, reject) => {
      this.client.exec(
        command,
        { pty: { cols: Math.max(10, cols), rows: Math.max(4, rows), term: "xterm-256color" } },
        (err, stream) => {
          if (err) {
            reject(err);
            return;
          }
          stream.on("data", (chunk: Buffer) => {
            onData(chunk.toString("utf8"));
          });
          stream.on("close", (code: number | null) => {
            onClose(code ?? 0);
          });
          resolve({
            write: (data: string) => {
              try {
                stream.write(data);
              } catch {
                // Stream already closed
              }
            },
            resize: (c: number, r: number) => {
              try {
                stream.setWindow(Math.max(4, r), Math.max(10, c), 0, 0);
              } catch {
                // Ignore resize error on closed stream
              }
            },
            close: () => {
              try {
                stream.close();
              } catch {
                // Ignore close error
              }
            },
          });
        },
      );
    });
  }

  public runInteractivePty(command: string): Promise<number> {
    if (!this.connected) return Promise.reject(new Error("Sessao SSH desconectada."));

    return new Promise<number>((resolve, reject) => {
      const cols = process.stdout.columns || 120;
      const rows = process.stdout.rows || 36;

      this.client.exec(
        command,
        { pty: { cols, rows, term: "xterm-256color" } },
        (err, stream) => {
          if (err) {
            reject(err);
            return;
          }

          const wasRaw = Boolean(process.stdin.isTTY && process.stdin.isRaw);
          if (process.stdin.isTTY) {
            process.stdin.setRawMode(true);
          }
          process.stdin.resume();

          const onStdin = (chunk: Buffer | string): void => {
            stream.write(chunk);
          };
          const onResize = (): void => {
            const c = process.stdout.columns || 120;
            const r = process.stdout.rows || 36;
            stream.setWindow(r, c, 0, 0);
          };

          process.stdin.on("data", onStdin);
          process.stdout.on("resize", onResize);
          stream.on("data", (chunk: Buffer) => {
            process.stdout.write(chunk);
          });

          const cleanup = (): void => {
            process.stdin.off("data", onStdin);
            process.stdout.off("resize", onResize);
            if (process.stdin.isTTY && !wasRaw) {
              try {
                process.stdin.setRawMode(false);
              } catch {
                // Ignore stream restore errors
              }
            }
          };

          stream.on("close", (code: number | null) => {
            cleanup();
            resolve(code ?? 0);
          });
          stream.on("error", (streamErr: Error) => {
            cleanup();
            reject(streamErr);
          });
        },
      );
    });
  }

  public async killProcess(pid: number): Promise<void> {
    const res = await this.exec(`kill ${Math.floor(pid)}`);
    if (res.code !== 0) throw new Error(res.stderr.trim() || `Falha ao encerrar PID ${pid}`);
  }

  public async refreshSystemInfo(): Promise<RemoteSystemInfo> {
    const probe = [
      "hostname",
      "echo '---POCKET_SEP---'",
      "pwd",
      "echo '---POCKET_SEP---'",
      "nproc 2>/dev/null || echo 1",
      "echo '---POCKET_SEP---'",
      "uname -sr",
      "echo '---POCKET_SEP---'",
      "free -m 2>/dev/null || true",
      "echo '---POCKET_SEP---'",
      "ps -eo pid,user,stat,rss,pcpu,comm --sort=-pcpu 2>/dev/null | head -n 18 || true",
    ].join("; ");
    const res = await this.exec(probe, 8000);
    this.info = parseRemoteSystemOutput(res.stdout, this.host, this.username);
    return this.info;
  }
}
