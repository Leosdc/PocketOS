import { sanitizeTerminalText, unwrapRedirectUrl } from "./httpClient.js";

export interface InlineLink {
  index: number;
  text: string;
  href: string;
}

export interface FormDefinition {
  id: number;
  action: string;
  method: "GET" | "POST";
  hiddenFields: Record<string, string>;
}

export interface PageBlock {
  kind: "h1" | "h2" | "text" | "link" | "nav" | "bullet" | "code" | "hr" | "image" | "input" | "buttons";
  text: string;
  href?: string;
  linkIndex?: number;
  navLinks?: InlineLink[];
  imgSrc?: string;
  imgAlt?: string;
  formId?: number;
  inputName?: string;
  inputValue?: string;
  inputPlaceholder?: string;
  buttons?: { label: string; formId: number; name?: string; value?: string }[];
  centered?: boolean;
}

export interface ParsedPage {
  title: string;
  url: string;
  blocks: PageBlock[];
  links: InlineLink[];
  forms: Record<number, FormDefinition>;
  blockedTrackers: number;
  blockedScripts: number;
}

const TRACKER_DOMAINS = [
  "doubleclick.net",
  "googlesyndication.com",
  "google-analytics.com",
  "googletagmanager.com",
  "facebook.net",
  "connect.facebook.net",
  "adservice.google",
  "taboola.com",
  "outbrain.com",
  "hotjar.com",
  "scorecardresearch.com",
  "criteo.com",
  "amazon-adsystem.com",
];

const SKIP_TAGS = new Set(["script", "style", "noscript", "svg", "iframe", "template", "head"]);
const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "main", "header", "footer", "nav", "aside",
  "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "tr", "td", "th",
  "blockquote", "pre", "br", "hr", "center", "form",
]);

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&nbsp;": " ",
    "&mdash;": "-",
    "&ndash;": "-",
    "&hellip;": "...",
    "&copy;": "(c)",
    "&reg;": "(R)",
    "&raquo;": ">>",
    "&laquo;": "<<",
    "&aacute;": "á",
    "&agrave;": "à",
    "&atilde;": "ã",
    "&acirc;": "â",
    "&eacute;": "é",
    "&ecirc;": "ê",
    "&iacute;": "í",
    "&oacute;": "ó",
    "&otilde;": "õ",
    "&ocirc;": "ô",
    "&uacute;": "ú",
    "&ccedil;": "ç",
    "&Ccedil;": "Ç",
  };
  return input.replace(/&[a-zA-Z0-9#]+;/g, (entity) => {
    if (named[entity]) return named[entity]!;
    const numMatch = entity.match(/^&#(\d+);$/);
    if (numMatch) {
      const cp = Number.parseInt(numMatch[1]!, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    }
    const hexMatch = entity.match(/^&#x([0-9a-fA-F]+);$/);
    if (hexMatch) {
      const cp = Number.parseInt(hexMatch[1]!, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    }
    return entity;
  });
}

function cleanText(raw: string): string {
  return sanitizeTerminalText(decodeHtmlEntities(raw))
    .replace(/\s+/g, " ")
    .trim();
}

function getAttr(attrs: string, name: string): string {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = attrs.match(re);
  if (!m) return "";
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? "").trim();
}

function pickImageSrc(attrs: string): string {
  const direct = getAttr(attrs, "src") || getAttr(attrs, "data-src") || getAttr(attrs, "data-lazy-src");
  if (direct && !direct.startsWith("data:")) return direct;
  const srcset = getAttr(attrs, "srcset") || getAttr(attrs, "data-srcset");
  if (srcset) {
    const first = srcset.split(",")[0]?.trim().split(/\s+/)[0];
    if (first && !first.startsWith("data:")) return first;
  }
  return "";
}

function resolveHref(href: string, baseUrl: string): string | null {
  const clean = decodeHtmlEntities(href.trim());
  if (!clean || clean.startsWith("#") || clean.startsWith("javascript:") || clean.startsWith("mailto:") || clean.startsWith("data:")) {
    return null;
  }
  try {
    const resolved = new URL(clean, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    return unwrapRedirectUrl(resolved.toString());
  } catch {
    return null;
  }
}

export function isTrackerUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return TRACKER_DOMAINS.some((d) => lower.includes(d));
}

function compactShortLinksToNav(blocks: PageBlock[]): PageBlock[] {
  const out: PageBlock[] = [];
  let navRun: InlineLink[] = [];

  const flushNav = (): void => {
    if (navRun.length === 0) return;
    if (navRun.length === 1) {
      const only = navRun[0]!;
      out.push({ kind: "link", text: only.text, href: only.href, linkIndex: only.index });
    } else {
      out.push({ kind: "nav", text: "", navLinks: [...navRun] });
    }
    navRun = [];
  };

  for (const b of blocks) {
    if (b.kind === "link" && b.href && b.linkIndex !== undefined && b.text.length <= 24) {
      navRun.push({ index: b.linkIndex, text: b.text, href: b.href });
      if (navRun.length >= 5) flushNav();
    } else {
      flushNav();
      out.push(b);
    }
  }
  flushNav();
  return out;
}

export function parseHtmlToDocument(
  html: string,
  baseUrl: string,
  shieldsEnabled = true,
): ParsedPage {
  let blockedScripts = 0;
  let blockedTrackers = 0;

  // Extract <title> before stripping head
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? cleanText(titleMatch[1]!.replace(/<[^>]+>/g, "")) || baseUrl : baseUrl;

  // Count scripts/iframes for Brave Shields and strip HTML comments
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => {
      blockedScripts++;
      if (isTrackerUrl(m)) blockedTrackers++;
      return "";
    })
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, () => {
      if (shieldsEnabled) blockedTrackers++;
      return "";
    });

  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1]! : cleaned;

  const rawBlocks: PageBlock[] = [];
  const links: InlineLink[] = [];
  const forms: Record<number, FormDefinition> = {};
  const seenLinkKeys = new Set<string>();
  const seenImages = new Set<string>();

  let skipDepth = 0;
  let inCenter = 0;
  let inHeading: "h1" | "h2" | null = null;
  let inListItem = false;
  let inPre = false;
  let inButton = false;
  let buttonText = "";

  let activeAnchorHref: string | null = null;
  let activeAnchorText = "";

  let nextFormId = 1;
  let activeFormId: number | null = null;
  let textBuf = "";
  let pendingButtons: { label: string; formId: number; name?: string; value?: string }[] = [];

  const flushButtons = (): void => {
    if (pendingButtons.length > 0) {
      rawBlocks.push({ kind: "buttons", text: "", buttons: [...pendingButtons], centered: inCenter > 0 });
      pendingButtons = [];
    }
  };

  const flushText = (): void => {
    const t = cleanText(textBuf);
    textBuf = "";
    if (!t) return;
    flushButtons();
    if (inHeading === "h1") {
      rawBlocks.push({ kind: "h1", text: t, centered: inCenter > 0 });
    } else if (inHeading === "h2") {
      rawBlocks.push({ kind: "h2", text: t, centered: inCenter > 0 });
    } else if (inPre) {
      rawBlocks.push({ kind: "code", text: t });
    } else if (inListItem) {
      rawBlocks.push({ kind: "bullet", text: t });
    } else {
      rawBlocks.push({ kind: "text", text: t, centered: inCenter > 0 });
    }
  };

  const flushAnchor = (): void => {
    if (!activeAnchorHref) return;
    const label = cleanText(activeAnchorText);
    const href = activeAnchorHref;
    activeAnchorHref = null;
    activeAnchorText = "";

    if (!label || label.length < 2) return;
    if (shieldsEnabled && isTrackerUrl(href)) {
      blockedTrackers++;
      return;
    }
    const key = `${label}|${href}`;
    if (seenLinkKeys.has(key)) return;
    seenLinkKeys.add(key);

    flushButtons();
    const idx = links.length + 1;
    links.push({ index: idx, text: label, href });
    rawBlocks.push({ kind: "link", text: label, href, linkIndex: idx });
  };

  // Real tag-by-tag tokenizer (handles arbitrary nesting cleanly!)
  let pos = 0;
  const len = bodyHtml.length;

  while (pos < len && rawBlocks.length < 320) {
    const lt = bodyHtml.indexOf("<", pos);
    if (lt === -1) {
      const tail = bodyHtml.slice(pos);
      if (skipDepth === 0) {
        if (inButton) buttonText += tail;
        else if (activeAnchorHref) activeAnchorText += tail;
        else textBuf += tail;
      }
      break;
    }

    if (lt > pos && skipDepth === 0) {
      const chunk = bodyHtml.slice(pos, lt);
      if (inButton) buttonText += chunk;
      else if (activeAnchorHref) activeAnchorText += chunk;
      else textBuf += chunk;
    }

    const gt = bodyHtml.indexOf(">", lt + 1);
    if (gt === -1) break;
    pos = gt + 1;

    const rawTag = bodyHtml.slice(lt + 1, gt).trim();
    if (!rawTag || rawTag.startsWith("!")) continue;

    const isClosing = rawTag.startsWith("/");
    const selfClosing = rawTag.endsWith("/");
    const cleanTag = rawTag.replace(/^\/|\/$/g, "").trim();
    const spaceIdx = cleanTag.search(/\s/);
    const tagName = (spaceIdx === -1 ? cleanTag : cleanTag.slice(0, spaceIdx)).toLowerCase();
    const attrs = spaceIdx === -1 ? "" : cleanTag.slice(spaceIdx + 1);

    if (SKIP_TAGS.has(tagName)) {
      if (isClosing) skipDepth = Math.max(0, skipDepth - 1);
      else if (!selfClosing) skipDepth++;
      continue;
    }
    if (skipDepth > 0) continue;

    if (tagName === "center") {
      if (isClosing) {
        flushText();
        flushButtons();
        inCenter = Math.max(0, inCenter - 1);
      } else {
        flushText();
        inCenter++;
      }
      continue;
    }

    if (tagName === "form") {
      if (isClosing) {
        flushText();
        flushButtons();
        activeFormId = null;
      } else {
        flushText();
        const actionRaw = getAttr(attrs, "action") || baseUrl;
        const action = resolveHref(actionRaw, baseUrl) ?? baseUrl;
        const method = getAttr(attrs, "method").toUpperCase() === "POST" ? "POST" : "GET";
        const id = nextFormId++;
        forms[id] = { id, action, method, hiddenFields: {} };
        activeFormId = id;
      }
      continue;
    }

    if (tagName === "a") {
      if (isClosing) {
        flushAnchor();
      } else {
        flushText();
        const resolved = resolveHref(getAttr(attrs, "href"), baseUrl);
        if (resolved) {
          activeAnchorHref = resolved;
          activeAnchorText = "";
        }
      }
      continue;
    }

    if (tagName === "button") {
      if (isClosing) {
        const label = cleanText(buttonText) || "Botao";
        pendingButtons.push({ label, formId: activeFormId ?? 0 });
        inButton = false;
        buttonText = "";
      } else {
        flushText();
        inButton = true;
        buttonText = "";
      }
      continue;
    }

    if (tagName === "img" && !isClosing) {
      const srcRaw = pickImageSrc(attrs);
      const resolved = resolveHref(srcRaw, baseUrl);
      if (!resolved || seenImages.has(resolved)) continue;
      if (shieldsEnabled && isTrackerUrl(resolved)) {
        blockedTrackers++;
        continue;
      }
      const wAttr = Number.parseInt(getAttr(attrs, "width"), 10);
      const hAttr = Number.parseInt(getAttr(attrs, "height"), 10);
      if ((wAttr > 0 && wAttr <= 8) || (hAttr > 0 && hAttr <= 8)) continue;

      seenImages.add(resolved);
      const alt = cleanText(getAttr(attrs, "alt")) || "Imagem";
      flushText();
      flushButtons();
      rawBlocks.push({ kind: "image", text: alt, imgSrc: resolved, imgAlt: alt, centered: inCenter > 0 });
      continue;
    }

    if (tagName === "input" && !isClosing) {
      const type = (getAttr(attrs, "type") || "text").toLowerCase();
      const name = getAttr(attrs, "name");
      const value = getAttr(attrs, "value");
      const placeholder = getAttr(attrs, "placeholder") || getAttr(attrs, "title") || getAttr(attrs, "aria-label");

      if (type === "hidden") {
        if (activeFormId && name && forms[activeFormId]) {
          forms[activeFormId]!.hiddenFields[name] = value;
        }
        continue;
      }
      if (type === "submit" || type === "button") {
        flushText();
        pendingButtons.push({
          label: cleanText(value) || "Enviar",
          formId: activeFormId ?? 0,
          name: name || undefined,
          value: value || undefined,
        });
        continue;
      }
      if (type === "text" || type === "search" || type === "email" || type === "url" || type === "") {
        flushText();
        flushButtons();
        let formId = activeFormId;
        if (!formId) {
          formId = nextFormId++;
          forms[formId] = { id: formId, action: baseUrl, method: "GET", hiddenFields: {} };
        }
        rawBlocks.push({
          kind: "input",
          text: value,
          formId,
          inputName: name || "q",
          inputValue: value,
          inputPlaceholder: cleanText(placeholder) || "Digite aqui e pressione Enter...",
          centered: inCenter > 0,
        });
      }
      continue;
    }

    if (tagName === "hr") {
      flushText();
      flushButtons();
      rawBlocks.push({ kind: "hr", text: "" });
      continue;
    }

    if (tagName === "h1") {
      flushText();
      inHeading = isClosing ? null : "h1";
      continue;
    }
    if (tagName === "h2" || tagName === "h3") {
      flushText();
      inHeading = isClosing ? null : "h2";
      continue;
    }
    if (tagName === "li") {
      flushText();
      inListItem = !isClosing;
      continue;
    }
    if (tagName === "pre") {
      flushText();
      inPre = !isClosing;
      continue;
    }
    if (BLOCK_TAGS.has(tagName)) {
      flushText();
    }
  }

  flushAnchor();
  flushText();
  flushButtons();

  const blocks = compactShortLinksToNav(rawBlocks);

  return {
    title,
    url: baseUrl,
    blocks,
    links,
    forms,
    blockedTrackers: shieldsEnabled ? blockedTrackers : 0,
    blockedScripts: shieldsEnabled ? blockedScripts : 0,
  };
}
