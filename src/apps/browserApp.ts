import { fetchUrl, normalizeUserUrl, sanitizeTerminalText } from "../net/httpClient.js";
import { PageBlock, ParsedPage, parseHtmlToDocument } from "../net/htmlReader.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

interface RenderedLine {
  text: string;
  kind: PageBlock["kind"];
  href?: string;
}

const BOOKMARKS: { label: string; url: string; desc: string }[] = [
  { label: "Debian.org", url: "https://www.debian.org", desc: "Sistema Operacional Universal" },
  { label: "Hacker News", url: "https://news.ycombinator.com", desc: "Noticias de tecnologia e dev" },
  { label: "Wikipedia (Debian)", url: "https://pt.wikipedia.org/wiki/Debian", desc: "Enciclopedia livre em PT-BR" },
  { label: "DuckDuckGo Lite", url: "https://lite.duckduckgo.com/lite/", desc: "Busca privada sem trackers" },
  { label: "Example.com", url: "https://example.com", desc: "Pagina leve de teste HTTP" },
];

function wrapParagraph(text: string, width: number): string[] {
  const safeW = Math.max(8, width);
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let curr = "";

  for (const word of words) {
    if (!word) continue;
    if (curr.length === 0) {
      curr = word.length > safeW ? word.slice(0, safeW) : word;
    } else if (curr.length + 1 + word.length <= safeW) {
      curr += ` ${word}`;
    } else {
      lines.push(curr);
      curr = word.length > safeW ? word.slice(0, safeW) : word;
    }
  }
  if (curr) lines.push(curr);
  return lines.length > 0 ? lines : [""];
}

export class BrowserApp implements WindowApp {
  public readonly appType = "browser";
  private readonly actions: DesktopActions;

  private shieldsEnabled = true;
  private totalBlockedSession = 0;
  private history: string[] = ["pocket://home"];
  private historyIdx = 0;

  private urlInput = "pocket://home";
  private editingUrl = false;
  private loading = false;
  private scrollRow = 0;
  private statusLine = "PocketBrave Origin pronto | Clique na URL ou aperte Ctrl+L";

  private page: ParsedPage;
  private lastRenderedLines: RenderedLine[] = [];

  constructor(actions: DesktopActions, initialUrl?: string) {
    this.actions = actions;
    this.page = this.buildHomePage();
    if (initialUrl && initialUrl.trim()) {
      void this.navigate(initialUrl, true);
    }
  }

  public getTitle(): string {
    const t = this.page.title.slice(0, 26);
    return `PocketBrave - ${t}`;
  }

  private buildHomePage(): ParsedPage {
    const blocks: PageBlock[] = [
      { kind: "h1", text: "POCKET BRAVE ORIGIN  (Shields Ativos)" },
      {
        kind: "text",
        text: `Navegador privado usando a internet real do seu PC. Scripts e rastreadores bloqueados nesta sessao: ${this.totalBlockedSession}.`,
      },
      { kind: "hr", text: "" },
      { kind: "h2", text: "Favoritos Rapidos (clique com o mouse):" },
    ];

    const links: { index: number; text: string; href: string }[] = [];
    BOOKMARKS.forEach((bm, idx) => {
      const num = idx + 1;
      const label = `${bm.label} - ${bm.desc}`;
      links.push({ index: num, text: label, href: bm.url });
      blocks.push({ kind: "link", text: label, href: bm.url, linkIndex: num });
    });

    blocks.push({ kind: "hr", text: "" });
    blocks.push({
      kind: "text",
      text: "Dica: clique na barra de endereco acima (ou aperte Ctrl+L), digite qualquer site (ex.: g1.globo.com) ou termo de busca (ex.: linux debian) e pressione Enter!",
    });

    return {
      title: "Inicio",
      url: "pocket://home",
      blocks,
      links,
      blockedTrackers: 0,
      blockedScripts: 0,
    };
  }

  public async navigate(rawTarget: string, pushHistory = true): Promise<void> {
    let target: string;
    try {
      target = normalizeUserUrl(rawTarget);
    } catch (err) {
      this.statusLine = `URL invalida: ${(err as Error).message}`;
      this.actions.requestRender();
      return;
    }

    this.editingUrl = false;
    this.urlInput = target;
    this.scrollRow = 0;

    if (pushHistory && this.history[this.historyIdx] !== target) {
      this.history = this.history.slice(0, this.historyIdx + 1);
      this.history.push(target);
      this.historyIdx = this.history.length - 1;
    }

    if (target === "pocket://home") {
      this.loading = false;
      this.page = this.buildHomePage();
      this.statusLine = `Inicio | Shields: ${this.shieldsEnabled ? "ON" : "OFF"} (${this.totalBlockedSession} bloqueados na sessao)`;
      this.actions.requestRender();
      return;
    }

    this.loading = true;
    this.statusLine = `Conectando a ${target} ...`;
    this.actions.requestRender();

    try {
      const res = await fetchUrl(target);
      this.urlInput = res.url;
      const isHtml = res.contentType.includes("html") || res.body.trimStart().startsWith("<");

      if (isHtml) {
        this.page = parseHtmlToDocument(res.body, res.url, this.shieldsEnabled);
      } else {
        const cleanLines = sanitizeTerminalText(res.body).split("\n").slice(0, 200);
        this.page = {
          title: res.url,
          url: res.url,
          blocks: cleanLines.map((line) => ({ kind: "code", text: line })),
          links: [],
          blockedTrackers: 0,
          blockedScripts: 0,
        };
      }

      const blockedNow = this.page.blockedScripts + this.page.blockedTrackers;
      this.totalBlockedSession += blockedNow;
      this.statusLine =
        `HTTP ${res.status} (${res.elapsedMs}ms) | Shields: ${this.shieldsEnabled ? `ON (-${blockedNow})` : "OFF"} | ${this.page.links.length} links`;
    } catch (err) {
      const msg = (err as Error).message || "Falha de rede";
      this.page = {
        title: "Erro de Conexao",
        url: target,
        blocks: [
          { kind: "h1", text: "Nao foi possivel acessar este site" },
          { kind: "text", text: `URL: ${target}` },
          { kind: "text", text: `Detalhe: ${sanitizeTerminalText(msg)}` },
          { kind: "text", text: "Verifique sua conexao de internet ou tente outro endereco." },
        ],
        links: [],
        blockedTrackers: 0,
        blockedScripts: 0,
      };
      this.statusLine = `Erro: ${sanitizeTerminalText(msg)}`;
    } finally {
      this.loading = false;
      this.actions.requestRender();
    }
  }

  private buildRenderedLines(width: number): RenderedLine[] {
    const out: RenderedLine[] = [];
    const innerW = Math.max(12, width - 2);

    for (const block of this.page.blocks) {
      if (block.kind === "hr") {
        out.push({ text: "-".repeat(innerW), kind: "hr" });
        continue;
      }
      if (block.kind === "h1") {
        for (const l of wrapParagraph(block.text, innerW)) out.push({ text: l, kind: "h1" });
        out.push({ text: "", kind: "text" });
        continue;
      }
      if (block.kind === "h2") {
        out.push({ text: "", kind: "text" });
        for (const l of wrapParagraph(block.text, innerW)) out.push({ text: l, kind: "h2" });
        continue;
      }
      if (block.kind === "link") {
        const prefix = `[${block.linkIndex ?? "*"}] `;
        const wrapped = wrapParagraph(`${prefix}${block.text}`, innerW);
        for (const l of wrapped) {
          out.push({ text: l, kind: "link", href: block.href });
        }
        continue;
      }
      if (block.kind === "bullet") {
        for (const l of wrapParagraph(`* ${block.text}`, innerW)) out.push({ text: l, kind: "bullet" });
        continue;
      }
      if (block.kind === "code") {
        out.push({ text: block.text.slice(0, innerW), kind: "code" });
        continue;
      }
      for (const l of wrapParagraph(block.text, innerW)) out.push({ text: l, kind: "text" });
      out.push({ text: "", kind: "text" });
    }
    return out;
  }

  public render(buf: FrameBuffer, rect: Rect, theme: ThemePalette): void {
    buf.fillRect(rect, { fg: theme.windowFg, bg: theme.surfaceBg });

    // Row 0: Navigation toolbar
    buf.fillRect({ x: rect.x, y: rect.y, w: rect.w, h: 1 }, { fg: theme.windowFg, bg: theme.windowBg });
    buf.drawText(rect.x + 1, rect.y, "[<]", {
      fg: this.historyIdx > 0 ? theme.accent : theme.mutedFg,
      bg: theme.windowBg,
      bold: true,
    });
    buf.drawText(rect.x + 5, rect.y, "[>]", {
      fg: this.historyIdx < this.history.length - 1 ? theme.accent : theme.mutedFg,
      bg: theme.windowBg,
      bold: true,
    });
    buf.drawText(rect.x + 9, rect.y, "[R]", { fg: theme.accent, bg: theme.windowBg, bold: true });
    buf.drawText(rect.x + 13, rect.y, "[H]", { fg: theme.accent, bg: theme.windowBg, bold: true });

    const shieldLabel = this.shieldsEnabled ? "[Shields: ON ]" : "[Shields: OFF]";
    buf.drawText(rect.x + 18, rect.y, shieldLabel, {
      fg: this.shieldsEnabled ? theme.success : theme.warning,
      bg: theme.windowBg,
      bold: true,
    });

    if (this.loading) {
      buf.drawText(rect.x + 34, rect.y, "Carregando...", { fg: theme.warning, bg: theme.windowBg, bold: true });
    }

    // Row 1: URL bar
    const urlBg = this.editingUrl ? theme.selectionBg : theme.surfaceBg;
    const urlFg = this.editingUrl ? theme.selectionFg : theme.windowFg;
    buf.fillRect({ x: rect.x, y: rect.y + 1, w: rect.w, h: 1 }, { fg: urlFg, bg: urlBg });
    buf.drawText(rect.x + 1, rect.y + 1, "URL:", { fg: theme.accent, bg: urlBg, bold: true });
    const urlDisplay = this.urlInput + (this.editingUrl ? "_" : "");
    buf.drawText(rect.x + 6, rect.y + 1, urlDisplay, { fg: urlFg, bg: urlBg }, Math.max(1, rect.w - 7));

    // Body area (rows 2 .. rect.h - 2)
    const bodyY = rect.y + 2;
    const bodyH = Math.max(1, rect.h - 3);
    this.lastRenderedLines = this.buildRenderedLines(rect.w);

    const maxScroll = Math.max(0, this.lastRenderedLines.length - bodyH);
    this.scrollRow = Math.max(0, Math.min(this.scrollRow, maxScroll));

    for (let row = 0; row < bodyH; row++) {
      const line = this.lastRenderedLines[this.scrollRow + row];
      if (!line) continue;
      let fg = theme.windowFg;
      let bold = false;
      let underline = false;
      if (line.kind === "h1") {
        fg = theme.accent;
        bold = true;
      } else if (line.kind === "h2") {
        fg = theme.success;
        bold = true;
      } else if (line.kind === "link") {
        fg = theme.accent;
        underline = true;
      } else if (line.kind === "hr" || line.kind === "code") {
        fg = theme.mutedFg;
      }
      buf.drawText(rect.x + 1, bodyY + row, line.text, { fg, bg: theme.surfaceBg, bold, underline }, rect.w - 2);
    }

    // Footer status bar
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.windowBg });
    buf.drawText(rect.x + 1, footY, this.statusLine, { fg: theme.mutedFg, bg: theme.windowBg }, rect.w - 2);
  }

  public onKey(ev: KeyEvent): void {
    if (ev.ctrl && ev.name === "l") {
      this.editingUrl = true;
      return;
    }

    if (this.editingUrl) {
      if (ev.name === "escape") {
        this.editingUrl = false;
        this.urlInput = this.page.url;
        return;
      }
      if (ev.name === "enter") {
        void this.navigate(this.urlInput, true);
        return;
      }
      if (ev.name === "backspace") {
        this.urlInput = this.urlInput.slice(0, -1);
      } else if (ev.char && !ev.ctrl && !ev.alt) {
        this.urlInput += ev.char;
      }
      return;
    }

    if (ev.name === "up") this.scrollRow = Math.max(0, this.scrollRow - 1);
    else if (ev.name === "down") this.scrollRow += 1;
    else if (ev.name === "pageup") this.scrollRow = Math.max(0, this.scrollRow - 8);
    else if (ev.name === "pagedown") this.scrollRow += 8;
    else if (ev.name === "backspace" && this.historyIdx > 0) {
      this.historyIdx--;
      void this.navigate(this.history[this.historyIdx]!, false);
    }
  }

  public onMouse(ev: MouseEvent, localX: number, localY: number, rect: Rect): void {
    if (ev.action === "scroll") {
      const delta = (ev.scrollDelta ?? 0) > 0 ? 3 : -3;
      this.scrollRow = Math.max(0, this.scrollRow + delta);
      return;
    }

    if (ev.action !== "down" || ev.button !== "left") return;

    // Row 0: Toolbar buttons
    if (localY === 0) {
      if (localX >= 1 && localX <= 3 && this.historyIdx > 0) {
        this.historyIdx--;
        void this.navigate(this.history[this.historyIdx]!, false);
      } else if (localX >= 5 && localX <= 7 && this.historyIdx < this.history.length - 1) {
        this.historyIdx++;
        void this.navigate(this.history[this.historyIdx]!, false);
      } else if (localX >= 9 && localX <= 11) {
        void this.navigate(this.page.url, false);
      } else if (localX >= 13 && localX <= 15) {
        void this.navigate("pocket://home", true);
      } else if (localX >= 18 && localX <= 31) {
        this.shieldsEnabled = !this.shieldsEnabled;
        this.statusLine = `Brave Shields: ${this.shieldsEnabled ? "ATIVADO" : "DESATIVADO"}`;
        void this.navigate(this.page.url, false);
      }
      return;
    }

    // Row 1: URL bar click
    if (localY === 1) {
      this.editingUrl = true;
      if (this.urlInput === "pocket://home") this.urlInput = "";
      return;
    }

    this.editingUrl = false;

    // Body link click
    if (localY >= 2 && localY < rect.h - 1) {
      const lineIdx = this.scrollRow + (localY - 2);
      const line = this.lastRenderedLines[lineIdx];
      if (line?.href) {
        void this.navigate(line.href, true);
      }
    }
  }
}
