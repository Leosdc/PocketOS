import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { decodePng, RgbaImage } from "./imageRenderer.js";

const BROWSER_CANDIDATES_WIN = [
  "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

const BROWSER_CANDIDATES_UNIX = [
  "/usr/bin/brave-browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
];

const SHIELD_BLOCK_PATTERNS = [
  "*doubleclick.net*",
  "*googlesyndication.com*",
  "*google-analytics.com*",
  "*googletagmanager.com*",
  "*connect.facebook.net*",
  "*adservice.google*",
  "*taboola.com*",
  "*outbrain.com*",
  "*hotjar.com*",
  "*criteo.com*",
  "*amazon-adsystem.com*",
];

export function findChromiumBinary(): string | null {
  const list = process.platform === "win32" ? BROWSER_CANDIDATES_WIN : BROWSER_CANDIDATES_UNIX;
  for (const candidate of list) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface TextOverlayItem {
  nx: number;
  ny: number;
  text: string;
  fg: string;
}

export class CdpBrowserEngine {
  private proc: ChildProcess | null = null;
  private ws: WebSocket | null = null;
  private userDataDir: string | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void }>();
  private viewportW = 800;
  private viewportH = 520;
  private closed = false;

  public async launch(viewportW = 800, viewportH = 520): Promise<void> {
    const bin = findChromiumBinary();
    if (!bin) throw new Error("Nenhum navegador Chromium/Edge/Brave encontrado.");

    this.viewportW = viewportW;
    this.viewportH = viewportH;
    const port = await getFreePort();
    this.userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pocketbrave-"));

    this.proc = spawn(
      bin,
      [
        "--headless=new",
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${this.userDataDir}`,
        `--window-size=${viewportW},${viewportH}`,
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--mute-audio",
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );

    // Wait for CDP endpoint to be ready (max ~8s)
    let wsUrl = "";
    for (let attempt = 0; attempt < 40; attempt++) {
      if (this.closed) return;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(500) });
        const targets = (await res.json()) as { type: string; webSocketDebuggerUrl?: string }[];
        const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // Still booting Chromium
      }
      await sleep(200);
    }

    if (!wsUrl) {
      this.close();
      throw new Error("Timeout iniciando motor Chromium Headless.");
    }

    await this.connectWebSocket(wsUrl);
    await this.send("Page.enable");
    await this.send("Network.enable");
    await this.setViewport(viewportW, viewportH);
    await this.setShields(true);
  }

  private connectWebSocket(wsUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error("Timeout conectando CDP WebSocket")), 5000);

      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("Erro na conexao CDP WebSocket"));
      });
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            id?: number;
            result?: unknown;
            error?: { message?: string };
          };
          if (msg.id && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message ?? "CDP error"));
            else p.resolve(msg.result);
          }
        } catch {
          // Ignore malformed CDP message
        }
      });
    });
  }

  private send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Motor Chromium nao conectado."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 12_000);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws!.send(JSON.stringify({ id, method, params }));
    });
  }

  public async setShields(enabled: boolean): Promise<void> {
    await this.send("Network.setBlockedURLs", {
      urls: enabled ? SHIELD_BLOCK_PATTERNS : [],
    }).catch(() => undefined);
  }

  public async setViewport(width: number, height: number): Promise<void> {
    this.viewportW = Math.max(320, Math.round(width));
    this.viewportH = Math.max(240, Math.round(height));
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: this.viewportW,
      height: this.viewportH,
      deviceScaleFactor: 1,
      mobile: false,
    }).catch(() => undefined);
  }

  public async navigate(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await sleep(900);
  }

  public async reload(): Promise<void> {
    await this.send("Page.reload", { ignoreCache: false });
    await sleep(700);
  }

  public async back(): Promise<void> {
    await this.send("Runtime.evaluate", { expression: "window.history.back()" });
    await sleep(500);
  }

  public async forward(): Promise<void> {
    await this.send("Runtime.evaluate", { expression: "window.history.forward()" });
    await sleep(500);
  }

  public async getPageInfo(): Promise<{ url: string; title: string }> {
    try {
      const res = (await this.send("Runtime.evaluate", {
        expression: "JSON.stringify({ url: location.href, title: document.title || location.href })",
        returnByValue: true,
      })) as { result?: { value?: string } };
      if (res?.result?.value) {
        return JSON.parse(res.result.value) as { url: string; title: string };
      }
    } catch {
      // Ignore eval error during navigation
    }
    return { url: "", title: "" };
  }

  public async clickAt(normX: number, normY: number): Promise<void> {
    const x = Math.round(Math.max(0, Math.min(1, normX)) * this.viewportW);
    const y = Math.round(Math.max(0, Math.min(1, normY)) * this.viewportH);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }

  public async scrollAt(normX: number, normY: number, deltaY: number): Promise<void> {
    const x = Math.round(Math.max(0, Math.min(1, normX)) * this.viewportW);
    const y = Math.round(Math.max(0, Math.min(1, normY)) * this.viewportH);
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY,
    });
  }

  public async sendText(char: string): Promise<void> {
    await this.send("Input.insertText", { text: char });
  }

  public async sendSpecialKey(key: string, code: string, windowsVirtualKeyCode: number): Promise<void> {
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
  }

  public async captureTextOverlays(): Promise<TextOverlayItem[]> {
    const expr = `(() => {
      const vw = window.innerWidth || 960;
      const vh = window.innerHeight || 620;
      const out = [];
      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode()) && out.length < 180) {
        const text = (node.nodeValue || "").replace(/\\s+/g, " ").trim();
        if (!text || text.length < 2) continue;
        const parent = node.parentElement;
        if (!parent) continue;
        const tag = parent.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
        const style = getComputedStyle(parent);
        if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (r.width < 4 || r.height < 6 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
        const m = (style.color || "").match(/\\d+/g);
        let fg = "#ffffff";
        if (m && m.length >= 3) {
          const hex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0");
          fg = "#" + hex(m[0]) + hex(m[1]) + hex(m[2]);
        }
        out.push({ nx: Math.max(0, r.left / vw), ny: Math.max(0, r.top / vh), text: text.slice(0, 64), fg });
      }
      return JSON.stringify(out);
    })()`;
    try {
      const res = (await this.send("Runtime.evaluate", { expression: expr, returnByValue: true })) as {
        result?: { value?: string };
      };
      if (res?.result?.value) return JSON.parse(res.result.value) as TextOverlayItem[];
    } catch {
      // Ignore overlay eval error during navigation
    }
    return [];
  }

  public async captureFrame(): Promise<RgbaImage | null> {
    const res = (await this.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    })) as { data?: string };
    if (!res?.data) return null;
    const pngBuf = Buffer.from(res.data, "base64");
    return decodePng(pngBuf);
  }

  public close(): void {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      // Ignore ws close error
    }
    this.ws = null;
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // Ignore kill error
      }
      this.proc = null;
    }
    if (this.userDataDir) {
      try {
        fs.rmSync(this.userDataDir, { recursive: true, force: true });
      } catch {
        // Ignore temp dir cleanup error on Windows lock
      }
      this.userDataDir = null;
    }
  }
}
