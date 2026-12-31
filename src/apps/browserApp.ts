import { CdpBrowserEngine, findChromiumBinary, TextOverlayItem } from "../net/cdpBrowser.js";
import { fetchBinary, fetchUrl, normalizeUserUrl, sanitizeTerminalText } from "../net/httpClient.js";
import { FormDefinition, InlineLink, PageBlock, ParsedPage, parseHtmlToDocument } from "../net/htmlReader.js";
import { decodeImageBuffer, HalfBlockCell, renderImageToHalfBlocks, RgbaImage } from "../net/imageRenderer.js";
import { ThemePalette } from "../themes/themes.js";
import { FrameBuffer, Rect } from "../tui/buffer.js";
import { KeyEvent, MouseEvent } from "../tui/input.js";
import { DesktopActions, WindowApp } from "../wm/types.js";

interface HitTarget {
  startX: number;
  endX: number;
  kind: "link" | "input" | "button";
  href?: string;
  inputKey?: string;
  formId?: number;
  buttonName?: string;
  buttonValue?: string;
}

interface RenderedRow {
  kind: PageBlock["kind"] | "imgrow";
  text: string;
  centered?: boolean;
  imgCells?: HalfBlockCell[];
  imgOffsetX?: number;
  hits: HitTarget[];
}

const BOOKMARKS: { label: string; url: string; desc: string }[] = [
  { label: "Google", url: "https://www.google.com", desc: "Busca Google com logo TrueColor e caixa interativa" },
  { label: "Debian.org", url: "https://www.debian.org", desc: "Sistema Operacional Universal" },
  { label: "Wikipedia (Debian)", url: "https://pt.wikipedia.org/wiki/Debian", desc: "Enciclopedia livre com imagens" },
  { label: "Hacker News", url: "https://news.ycombinator.com", desc: "Noticias de tecnologia e dev" },
  { label: "DuckDuckGo Lite", url: "https://lite.duckduckgo.com/lite/", desc: "Busca privada sem trackers" },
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
  private imagesEnabled = true;
  private visualMode = findChromiumBinary() !== null;
  private cdp: CdpBrowserEngine | null = null;
  private cdpInitPromise: Promise<CdpBrowserEngine | null> | null = null;
  private cdpFrame: RgbaImage | null = null;
  private cdpOverlays: TextOverlayItem[] = [];
  private totalBlockedSession = 0;
  private history: string[] = ["pocket://home"];
  private historyIdx = 0;

  private urlInput = "pocket://home";
  private editingUrl = false;
  private activeInputKey: string | null = null;
  private inputValues = new Map<string, string>();
  private loading = false;
  private scrollRow = 0;
  private hoverHref: string | null = null;
  private statusLine = "PocketBrave Origin pronto | Clique na URL ou aperte Ctrl+L";

  private page: ParsedPage;
  private imageCache = new Map<string, RgbaImage | null>();
  private pendingImages = new Set<string>();
  private lastRows: RenderedRow[] = [];

  constructor(actions: DesktopActions, initialUrl?: string) {
    this.actions = actions;
    this.page = this.buildHomePage();
    if (initialUrl && initialUrl.trim()) {
      void this.navigate(initialUrl, true);
    }
  }

  public onClose(): void {
    this.cdp?.close();
    this.cdp = null;
    this.cdpInitPromise = null;
  }

  private async ensureCdp(): Promise<CdpBrowserEngine | null> {
    if (this.cdp) return this.cdp;
    if (this.cdpInitPromise) return this.cdpInitPromise;
    this.cdpInitPromise = (async () => {
      try {
        const engine = new CdpBrowserEngine();
        await engine.launch(960, 620);
        await engine.setShields(this.shieldsEnabled);
        this.cdp = engine;
        return engine;
      } catch (err) {
        this.visualMode = false;
        this.statusLine = `Chromium indisponivel (${(err as Error).message}) - usando modo Texto`;
        return null;
      } finally {
        this.cdpInitPromise = null;
      }
    })();
    return this.cdpInitPromise;
  }

  private async refreshCdpFrame(): Promise<void> {
    if (!this.cdp) return;
    try {
      const [frame, info, overlays] = await Promise.all([
        this.cdp.captureFrame(),
        this.cdp.getPageInfo(),
        this.cdp.captureTextOverlays(),
      ]);
      if (frame) this.cdpFrame = frame;
      this.cdpOverlays = overlays;
      if (info.url && info.url !== "about:blank") this.urlInput = info.url;
      if (info.title) this.page.title = sanitizeTerminalText(info.title);
    } catch {
      // Ignore transient capture errors mid-navigation
    }
    this.actions.requestRender();
  }

  private scheduleCdpRefresh(delayMs = 280): void {
    setTimeout(() => {
      void this.refreshCdpFrame();
    }, delayMs);
  }

  public getTitle(): string {
    return `PocketBrave - ${this.page.title.slice(0, 26)}`;
  }

  private buildHomePage(): ParsedPage {
    const homeForm: FormDefinition = {
      id: 1,
      action: "https://lite.duckduckgo.com/lite/",
      method: "GET",
      hiddenFields: {},
    };
    const blocks: PageBlock[] = [
      { kind: "h1", text: "POCKET BRAVE ORIGIN  (TrueColor Web Engine)", centered: true },
      {
        kind: "text",
        text: `Internet real do PC | Imagens PNG/JPEG em pixels 24-bit | Shields: ${this.totalBlockedSession} bloqueados na sessao.`,
        centered: true,
      },
      {
        kind: "input",
        text: "",
        formId: 1,
        inputName: "q",
        inputValue: "",
        inputPlaceholder: "Pesquisar na web (DuckDuckGo Lite)...",
        centered: true,
      },
      {
        kind: "buttons",
        text: "",
        buttons: [{ label: "Pesquisar na Web", formId: 1 }],
        centered: true,
      },
      { kind: "hr", text: "" },
      { kind: "h2", text: "Favoritos Rapidos (clique com o mouse):" },
    ];

    const links: InlineLink[] = [];
    BOOKMARKS.forEach((bm, idx) => {
      const num = idx + 1;
      const label = `${bm.label} - ${bm.desc}`;
      links.push({ index: num, text: label, href: bm.url });
      blocks.push({ kind: "link", text: label, href: bm.url, linkIndex: num });
    });

    return {
      title: "Inicio",
      url: "pocket://home",
      blocks,
      links,
      forms: { 1: homeForm },
      blockedTrackers: 0,
      blockedScripts: 0,
    };
  }

  public async navigate(rawTarget: string, pushHistory = true, redirectDepth = 0): Promise<void> {
    let target: string;
    try {
      target = normalizeUserUrl(rawTarget);
    } catch (err) {
      this.statusLine = `URL invalida: ${(err as Error).message}`;
      this.actions.requestRender();
      return;
    }

    this.editingUrl = false;
    this.activeInputKey = null;
    this.inputValues.clear();
    this.urlInput = target;
    this.scrollRow = 0;

    if (pushHistory && this.history[this.historyIdx] !== target) {
      this.history = this.history.slice(0, this.historyIdx + 1);
      this.history.push(target);
      this.historyIdx = this.history.length - 1;
    }

    if (target === "pocket://home") {
      this.loading = false;
      this.cdpFrame = null;
      this.page = this.buildHomePage();
      this.statusLine = `Inicio | Shields: ${this.shieldsEnabled ? "ON" : "OFF"} | Motor: ${this.visualMode ? "Chromium Real" : "Texto"}`;
      this.actions.requestRender();
      return;
    }

    this.loading = true;
    this.statusLine = `Conectando a ${target} ...`;
    this.actions.requestRender();

    // Full Chromium Headless CDP visual mode (CSS + JS + WebP/GIF/PNG/JPEG)
    if (this.visualMode) {
      try {
        const engine = await this.ensureCdp();
        if (engine) {
          await engine.navigate(target);
          await this.refreshCdpFrame();
          this.statusLine = `Chromium CDP | Shields: ${this.shieldsEnabled ? "ON" : "OFF"} | Clique/digite/role direto no site!`;
          this.loading = false;
          this.actions.requestRender();
          this.scheduleCdpRefresh(900);
          return;
        }
      } catch (err) {
        this.statusLine = `Erro CDP: ${(err as Error).message}`;
        this.loading = false;
        this.actions.requestRender();
        return;
      }
    }

    try {
      const res = await fetchUrl(target);
      this.urlInput = res.url;
      const isHtml = res.contentType.includes("html") || res.body.trimStart().startsWith("<");

      // Follow <meta http-equiv="refresh" content="0; url=..."> redirects safely (max 3 hops)
      if (isHtml && redirectDepth < 3) {
        const metaRefresh = res.body.match(
          /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+content\s*=\s*["'][^"']*url\s*=\s*([^"'\s>]+)/i,
        );
        if (metaRefresh?.[1]) {
          const nextUrl = new URL(metaRefresh[1], res.url).toString();
          if (nextUrl !== res.url) {
            await this.navigate(nextUrl, false, redirectDepth + 1);
            return;
          }
        }
      }

      if (isHtml) {
        this.page = parseHtmlToDocument(res.body, res.url, this.shieldsEnabled);
        this.appendJsFallbackIfNeeded(res.url);
      } else {
        const cleanLines = sanitizeTerminalText(res.body).split("\n").slice(0, 200);
        this.page = {
          title: res.url,
          url: res.url,
          blocks: cleanLines.map((line) => ({ kind: "code", text: line })),
          links: [],
          forms: {},
          blockedTrackers: 0,
          blockedScripts: 0,
        };
      }

      // Initialize form input values
      for (const b of this.page.blocks) {
        if (b.kind === "input" && b.formId !== undefined && b.inputName) {
          const key = `${b.formId}:${b.inputName}`;
          this.inputValues.set(key, b.inputValue ?? "");
        }
      }

      const blockedNow = this.page.blockedScripts + this.page.blockedTrackers;
      this.totalBlockedSession += blockedNow;
      const imgCount = this.page.blocks.filter((b) => b.kind === "image").length;
      this.statusLine =
        `HTTP ${res.status} (${res.elapsedMs}ms) | Shields: -${blockedNow} | ${imgCount} imgs | ${this.page.links.length} links`;

      if (this.imagesEnabled) {
        this.loadPageImages();
      }
    } catch (err) {
      const msg = (err as Error).message || "Falha de rede";
      this.page = {
        title: "Erro de Conexao",
        url: target,
        blocks: [
          { kind: "h1", text: "Nao foi possivel acessar este site" },
          { kind: "text", text: `URL: ${target}` },
          { kind: "text", text: `Detalhe: ${sanitizeTerminalText(msg)}` },
        ],
        links: [],
        forms: {},
        blockedTrackers: 0,
        blockedScripts: 0,
      };
      this.statusLine = `Erro: ${sanitizeTerminalText(msg)}`;
    } finally {
      this.loading = false;
      this.actions.requestRender();
    }
  }

  private appendJsFallbackIfNeeded(loadedUrl: string): void {
    try {
      const parsed = new URL(loadedUrl);
      const isGoogleSearch = parsed.hostname.includes("google.") && parsed.pathname.startsWith("/search");
      const query = parsed.searchParams.get("q");
      if (isGoogleSearch && query && this.page.links.length <= 4) {
        const ddgUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
        this.page.blocks.unshift(
          { kind: "h1", text: "Google Search exige JavaScript neste modo" },
          {
            kind: "text",
            text: `O Google bloqueia resultados HTML puros sem JS. Clique abaixo para pesquisar "${query}" no DuckDuckGo Lite (HTML puro, rapido e sem trackers):`,
          },
          {
            kind: "link",
            text: `Pesquisar "${query}" no DuckDuckGo Lite`,
            href: ddgUrl,
            linkIndex: 0,
          },
          { kind: "hr", text: "" },
        );
      }
    } catch {
      // Ignore URL parse error
    }
  }

  private loadPageImages(): void {
    const imgBlocks = this.page.blocks.filter((b) => b.kind === "image" && b.imgSrc).slice(0, 6);
    for (const block of imgBlocks) {
      const src = block.imgSrc!;
      if (this.imageCache.has(src) || this.pendingImages.has(src)) continue;
      this.pendingImages.add(src);
      void (async () => {
        try {
          const bin = await fetchBinary(src);
          const decoded = decodeImageBuffer(bin.data);
          this.imageCache.set(src, decoded);
        } catch {
          this.imageCache.set(src, null);
        } finally {
          this.pendingImages.delete(src);
          this.actions.requestRender();
        }
      })();
    }
  }

  private submitForm(formId: number, extraName?: string, extraValue?: string): void {
    const form = this.page.forms[formId] ?? Object.values(this.page.forms)[0];
    if (!form) return;

    try {
      const targetUrl = new URL(form.action);
      for (const [k, v] of Object.entries(form.hiddenFields)) {
        targetUrl.searchParams.set(k, v);
      }
      for (const [key, val] of this.inputValues.entries()) {
        const [fidStr, fieldName] = key.split(":");
        if (Number(fidStr) === form.id && fieldName) {
          targetUrl.searchParams.set(fieldName, val);
        }
      }
      if (extraName && extraValue) {
        targetUrl.searchParams.set(extraName, extraValue);
      }
      void this.navigate(targetUrl.toString(), true);
    } catch {
      this.statusLine = "Nao foi possivel enviar o formulario.";
    }
  }

  private buildRenderedRows(width: number, bgHex: string): RenderedRow[] {
    const rows: RenderedRow[] = [];
    const innerW = Math.max(16, width - 2);

    for (const block of this.page.blocks) {
      if (block.kind === "hr") {
        rows.push({ kind: "hr", text: "-".repeat(innerW), hits: [] });
        continue;
      }

      if (block.kind === "image" && block.imgSrc) {
        if (!this.imagesEnabled) {
          rows.push({ kind: "code", text: `[IMG: ${block.imgAlt ?? "imagem"}]`, centered: block.centered, hits: [] });
          continue;
        }
        const cached = this.imageCache.get(block.imgSrc);
        if (cached) {
          const rendered = renderImageToHalfBlocks(cached, Math.min(54, innerW - 2), 11, bgHex);
          const ox = block.centered ? Math.max(1, Math.floor((innerW - rendered.cols) / 2)) : 1;
          for (const line of rendered.cells) {
            rows.push({ kind: "imgrow", text: "", imgCells: line, imgOffsetX: ox, hits: [] });
          }
          rows.push({ kind: "text", text: "", hits: [] });
        } else if (this.pendingImages.has(block.imgSrc)) {
          rows.push({
            kind: "code",
            text: `[Carregando imagem: ${(block.imgAlt ?? "img").slice(0, 30)}...]`,
            centered: block.centered,
            hits: [],
          });
        } else {
          rows.push({
            kind: "code",
            text: `[IMG: ${(block.imgAlt ?? "imagem").slice(0, 40)}]`,
            centered: block.centered,
            hits: [],
          });
        }
        continue;
      }

      if (block.kind === "nav" && block.navLinks) {
        let lineText = "";
        let hits: HitTarget[] = [];
        for (const link of block.navLinks) {
          const item = `[${link.index}] ${link.text}`;
          if (lineText.length > 0 && lineText.length + 3 + item.length > innerW) {
            rows.push({ kind: "nav", text: lineText, hits });
            lineText = "";
            hits = [];
          }
          const startX = lineText.length === 0 ? 1 : lineText.length + 4;
          lineText = lineText.length === 0 ? item : `${lineText} | ${item}`;
          hits.push({ startX, endX: startX + item.length - 1, kind: "link", href: link.href });
        }
        if (lineText) rows.push({ kind: "nav", text: lineText, hits });
        rows.push({ kind: "text", text: "", hits: [] });
        continue;
      }

      if (block.kind === "input" && block.formId !== undefined && block.inputName) {
        const key = `${block.formId}:${block.inputName}`;
        const val = this.inputValues.get(key) ?? "";
        const focused = this.activeInputKey === key;
        const boxW = Math.min(46, Math.max(20, innerW - 6));
        const shown = (val || (focused ? "" : (block.inputPlaceholder ?? ""))).slice(0, boxW - 2);
        const content = `[ ${(shown + (focused ? "_" : "")).padEnd(boxW - 1)} ]`;
        const ox = block.centered ? Math.max(1, Math.floor((innerW - content.length) / 2) + 1) : 1;
        rows.push({
          kind: "input",
          text: content,
          centered: block.centered,
          hits: [{ startX: ox, endX: ox + content.length - 1, kind: "input", inputKey: key, formId: block.formId }],
        });
        continue;
      }

      if (block.kind === "buttons" && block.buttons) {
        const parts = block.buttons.map((b) => `[ ${b.label} ]`);
        const joined = parts.join("  ");
        const ox = block.centered ? Math.max(1, Math.floor((innerW - joined.length) / 2) + 1) : 1;
        const hits: HitTarget[] = [];
        let cursor = ox;
        block.buttons.forEach((b, idx) => {
          const p = parts[idx]!;
          hits.push({
            startX: cursor,
            endX: cursor + p.length - 1,
            kind: "button",
            formId: b.formId,
            buttonName: b.name,
            buttonValue: b.value,
          });
          cursor += p.length + 2;
        });
        rows.push({ kind: "buttons", text: joined, centered: block.centered, hits });
        rows.push({ kind: "text", text: "", hits: [] });
        continue;
      }

      if (block.kind === "link" && block.href) {
        const prefix = `[${block.linkIndex ?? "*"}] `;
        for (const l of wrapParagraph(`${prefix}${block.text}`, innerW)) {
          rows.push({
            kind: "link",
            text: l,
            hits: [{ startX: 1, endX: 1 + l.length - 1, kind: "link", href: block.href }],
          });
        }
        continue;
      }

      if (block.kind === "h1") {
        for (const l of wrapParagraph(block.text, innerW)) {
          rows.push({ kind: "h1", text: l, centered: block.centered, hits: [] });
        }
        rows.push({ kind: "text", text: "", hits: [] });
        continue;
      }

      if (block.kind === "h2") {
        for (const l of wrapParagraph(block.text, innerW)) {
          rows.push({ kind: "h2", text: l, centered: block.centered, hits: [] });
        }
        continue;
      }

      if (block.kind === "bullet") {
        for (const l of wrapParagraph(`* ${block.text}`, innerW)) {
          rows.push({ kind: "bullet", text: l, hits: [] });
        }
        continue;
      }

      if (block.kind === "code") {
        rows.push({ kind: "code", text: block.text.slice(0, innerW), hits: [] });
        continue;
      }

      for (const l of wrapParagraph(block.text, innerW)) {
        rows.push({ kind: "text", text: l, centered: block.centered, hits: [] });
      }
      rows.push({ kind: "text", text: "", hits: [] });
    }

    return rows;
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

    buf.drawText(rect.x + 18, rect.y, this.shieldsEnabled ? "[Shields: ON ]" : "[Shields: OFF]", {
      fg: this.shieldsEnabled ? theme.success : theme.warning,
      bg: theme.windowBg,
      bold: true,
    });
    buf.drawText(rect.x + 33, rect.y, this.visualMode ? "[Vis: Real]" : "[Vis: Text]", {
      fg: this.visualMode ? theme.success : theme.accent,
      bg: theme.windowBg,
      bold: true,
    });

    if (this.loading) {
      buf.drawText(rect.x + 45, rect.y, "Carregando...", { fg: theme.warning, bg: theme.windowBg, bold: true });
    }

    // Row 1: URL bar
    const urlBg = this.editingUrl ? theme.selectionBg : theme.surfaceBg;
    const urlFg = this.editingUrl ? theme.selectionFg : theme.windowFg;
    buf.fillRect({ x: rect.x, y: rect.y + 1, w: rect.w, h: 1 }, { fg: urlFg, bg: urlBg });
    buf.drawText(rect.x + 1, rect.y + 1, "URL:", { fg: theme.accent, bg: urlBg, bold: true });
    buf.drawText(
      rect.x + 6,
      rect.y + 1,
      this.urlInput + (this.editingUrl ? "_" : ""),
      { fg: urlFg, bg: urlBg },
      Math.max(1, rect.w - 7),
    );

    // Body
    const bodyY = rect.y + 2;
    const bodyH = Math.max(1, rect.h - 3);
    const innerW = Math.max(16, rect.w - 2);

    // Full-window TrueColor 24-bit Chromium screenshot + crisp text overlay (Browsh-style)!
    if (this.visualMode && this.cdpFrame && this.urlInput !== "pocket://home") {
      const rendered = renderImageToHalfBlocks(this.cdpFrame, rect.w, bodyH, theme.surfaceBg);
      for (let row = 0; row < rendered.rows && row < bodyH; row++) {
        const line = rendered.cells[row]!;
        for (let col = 0; col < line.length && col < rect.w; col++) {
          const cell = line[col]!;
          buf.setCell(rect.x + col, bodyY + row, "▀", { fg: cell.fg, bg: cell.bg });
        }
      }
      // Crisp text overlay on top of matching pixel background colors
      for (const ov of this.cdpOverlays) {
        const tx = Math.floor(ov.nx * rendered.cols);
        const ty = Math.floor(ov.ny * rendered.rows);
        if (ty < 0 || ty >= bodyH || tx < 0 || tx >= rect.w) continue;
        const clean = sanitizeTerminalText(ov.text);
        for (let k = 0; k < clean.length && tx + k < rect.w; k++) {
          const bgCell = rendered.cells[ty]?.[tx + k];
          const bg = bgCell?.bg ?? theme.surfaceBg;
          buf.setCell(rect.x + tx + k, bodyY + ty, clean[k]!, { fg: ov.fg, bg });
        }
      }
      const footY = rect.y + rect.h - 1;
      buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.windowBg });
      buf.drawText(rect.x + 1, footY, this.statusLine, { fg: theme.mutedFg, bg: theme.windowBg }, rect.w - 2);
      return;
    }

    this.lastRows = this.buildRenderedRows(rect.w, theme.surfaceBg);

    const maxScroll = Math.max(0, this.lastRows.length - bodyH);
    this.scrollRow = Math.max(0, Math.min(this.scrollRow, maxScroll));

    for (let row = 0; row < bodyH; row++) {
      const item = this.lastRows[this.scrollRow + row];
      if (!item) continue;
      const py = bodyY + row;

      if (item.kind === "imgrow" && item.imgCells) {
        const startX = rect.x + (item.imgOffsetX ?? 1);
        for (let c = 0; c < item.imgCells.length && startX + c < rect.x + rect.w - 1; c++) {
          const cell = item.imgCells[c]!;
          buf.setCell(startX + c, py, "▀", { fg: cell.fg, bg: cell.bg });
        }
        continue;
      }

      const ox = item.centered ? Math.max(1, Math.floor((innerW - item.text.length) / 2) + 1) : 1;

      if (item.kind === "input") {
        const hit = item.hits[0];
        const focused = hit?.inputKey === this.activeInputKey;
        buf.drawText(
          rect.x + ox,
          py,
          item.text,
          {
            fg: focused ? theme.selectionFg : theme.windowFg,
            bg: focused ? theme.selectionBg : theme.windowBg,
            bold: focused,
          },
          innerW,
        );
        continue;
      }

      if (item.kind === "buttons") {
        buf.drawText(
          rect.x + ox,
          py,
          item.text,
          { fg: theme.accentFg, bg: theme.accent, bold: true },
          innerW,
        );
        continue;
      }

      let fg = theme.windowFg;
      let bold = false;
      let underline = false;
      if (item.kind === "h1") {
        fg = theme.accent;
        bold = true;
      } else if (item.kind === "h2") {
        fg = theme.success;
        bold = true;
      } else if (item.kind === "link" || item.kind === "nav") {
        fg = theme.accent;
        underline = true;
      } else if (item.kind === "hr" || item.kind === "code") {
        fg = theme.mutedFg;
      }

      buf.drawText(rect.x + ox, py, item.text, { fg, bg: theme.surfaceBg, bold, underline }, innerW);
    }

    // Footer status bar (shows hovered link URL just like Chrome/Brave!)
    const footY = rect.y + rect.h - 1;
    buf.fillRect({ x: rect.x, y: footY, w: rect.w, h: 1 }, { fg: theme.mutedFg, bg: theme.windowBg });
    const footText = this.hoverHref ? `Link -> ${this.hoverHref}` : this.statusLine;
    buf.drawText(
      rect.x + 1,
      footY,
      footText,
      { fg: this.hoverHref ? theme.accent : theme.mutedFg, bg: theme.windowBg },
      rect.w - 2,
    );
  }

  public onKey(ev: KeyEvent): void {
    if (ev.ctrl && ev.name === "l") {
      this.editingUrl = true;
      this.activeInputKey = null;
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

    if (this.activeInputKey) {
      if (ev.name === "escape") {
        this.activeInputKey = null;
        return;
      }
      if (ev.name === "enter") {
        const fid = Number(this.activeInputKey.split(":")[0]);
        this.submitForm(fid);
        return;
      }
      const prev = this.inputValues.get(this.activeInputKey) ?? "";
      if (ev.name === "backspace") {
        this.inputValues.set(this.activeInputKey, prev.slice(0, -1));
      } else if (ev.char && !ev.ctrl && !ev.alt) {
        this.inputValues.set(this.activeInputKey, prev + ev.char);
      }
      return;
    }

    // Forward typing directly into live Chromium page in Visual mode
    if (this.visualMode && this.cdp && this.urlInput !== "pocket://home") {
      if (ev.name === "enter") {
        void this.cdp.sendSpecialKey("Enter", "Enter", 13).then(() => {
          this.scheduleCdpRefresh(350);
          this.scheduleCdpRefresh(1100);
        });
      } else if (ev.name === "backspace") {
        void this.cdp.sendSpecialKey("Backspace", "Backspace", 8).then(() => this.scheduleCdpRefresh(150));
      } else if (ev.name === "tab") {
        void this.cdp.sendSpecialKey("Tab", "Tab", 9).then(() => this.scheduleCdpRefresh(150));
      } else if (ev.name === "escape") {
        void this.cdp.sendSpecialKey("Escape", "Escape", 27).then(() => this.scheduleCdpRefresh(150));
      } else if (ev.name === "up") {
        void this.cdp.scrollAt(0.5, 0.5, -180).then(() => this.scheduleCdpRefresh(150));
      } else if (ev.name === "down") {
        void this.cdp.scrollAt(0.5, 0.5, 180).then(() => this.scheduleCdpRefresh(150));
      } else if (ev.char && !ev.ctrl && !ev.alt) {
        void this.cdp.sendText(ev.char).then(() => this.scheduleCdpRefresh(120));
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
      if (this.visualMode && this.cdp && this.urlInput !== "pocket://home") {
        const dy = (ev.scrollDelta ?? 0) > 0 ? 240 : -240;
        const bodyH = Math.max(1, rect.h - 3);
        const nx = localX / Math.max(1, rect.w);
        const ny = Math.max(0, (localY - 2) / bodyH);
        void this.cdp.scrollAt(nx, ny, dy).then(() => this.scheduleCdpRefresh(160));
        return;
      }
      const delta = (ev.scrollDelta ?? 0) > 0 ? 3 : -3;
      this.scrollRow = Math.max(0, this.scrollRow + delta);
      return;
    }

    // Hover link preview in status bar
    if (ev.action === "move") {
      let found: string | null = null;
      if (localY >= 2 && localY < rect.h - 1) {
        const row = this.lastRows[this.scrollRow + (localY - 2)];
        if (row) {
          for (const hit of row.hits) {
            if (localX >= hit.startX && localX <= hit.endX && hit.href) {
              found = hit.href;
              break;
            }
          }
        }
      }
      this.hoverHref = found;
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
        void this.cdp?.setShields(this.shieldsEnabled);
        void this.navigate(this.urlInput, false);
      } else if (localX >= 33 && localX <= 43) {
        this.visualMode = !this.visualMode;
        if (!this.visualMode) this.cdpFrame = null;
        if (this.urlInput !== "pocket://home") void this.navigate(this.urlInput, false);
      }
      return;
    }

    // Row 1: URL bar click
    if (localY === 1) {
      this.editingUrl = true;
      this.activeInputKey = null;
      if (this.urlInput === "pocket://home") this.urlInput = "";
      return;
    }

    this.editingUrl = false;

    // Body click in live Chromium Visual mode -> real pixel click!
    if (this.visualMode && this.cdp && this.urlInput !== "pocket://home" && localY >= 2 && localY < rect.h - 1) {
      const bodyH = Math.max(1, rect.h - 3);
      const nx = localX / Math.max(1, rect.w);
      const ny = (localY - 2) / bodyH;
      this.statusLine = "Clicando na pagina...";
      void this.cdp.clickAt(nx, ny).then(() => {
        this.scheduleCdpRefresh(280);
        this.scheduleCdpRefresh(1000);
      });
      return;
    }

    // Body hit testing (links, inputs, buttons)
    if (localY >= 2 && localY < rect.h - 1) {
      const rowIdx = this.scrollRow + (localY - 2);
      const row = this.lastRows[rowIdx];
      if (!row) return;

      for (const hit of row.hits) {
        if (localX >= hit.startX && localX <= hit.endX) {
          if (hit.kind === "link" && hit.href) {
            void this.navigate(hit.href, true);
          } else if (hit.kind === "input" && hit.inputKey) {
            this.activeInputKey = hit.inputKey;
            this.statusLine = "Digitando no campo do site (Enter para enviar, Esc para sair)";
          } else if (hit.kind === "button" && hit.formId !== undefined) {
            this.submitForm(hit.formId, hit.buttonName, hit.buttonValue);
          }
          return;
        }
      }
      this.activeInputKey = null;
    }
  }
}
