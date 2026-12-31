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
    if (numMatch) return String.fromCodePoint(Number.parseInt(numMatch[1]!, 10));
    const hexMatch = entity.match(/^&#x([0-9a-fA-F]+);$/);
    if (hexMatch) return String.fromCodePoint(Number.parseInt(hexMatch[1]!, 16));
    return entity;
  });
}

function cleanText(raw: string): string {
  return sanitizeTerminalText(decodeHtmlEntities(raw.replace(/<[^>]+>/g, " ")))
    .replace(/\s+/g, " ")
    .trim();
}

function getAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = attrs.match(re);
  if (!m) return "";
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? "").trim();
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
  let source = html;

  const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? cleanText(titleMatch[1]!) || baseUrl : baseUrl;

  source = source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => {
    blockedScripts++;
    if (isTrackerUrl(m)) blockedTrackers++;
    return "";
  });
  source = source.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, () => {
    if (shieldsEnabled) blockedTrackers++;
    return "";
  });
  source = source.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  source = source.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "");
  source = source.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "");
  source = source.replace(/<!--[\s\S]*?-->/g, "");

  const bodyMatch = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1]! : source;

  const rawBlocks: PageBlock[] = [];
  const links: InlineLink[] = [];
  const forms: Record<number, FormDefinition> = {};
  const seenLinkKeys = new Set<string>();
  const seenImages = new Set<string>();

  let nextFormId = 1;
  let activeFormId: number | null = null;
  let inCenter = false;
  let pendingButtons: { label: string; formId: number; name?: string; value?: string }[] = [];

  const flushButtons = (): void => {
    if (pendingButtons.length > 0) {
      rawBlocks.push({ kind: "buttons", text: "", buttons: [...pendingButtons], centered: inCenter });
      pendingButtons = [];
    }
  };

  // Unified scanner for semantic tags, forms, inputs, buttons and images in document order
  const tokenRe =
    /<(\/?)(form|center)\b([^>]*)>|<(img|input|hr)\b([^>]*)\/?>|<(h1|h2|h3|p|li|pre|blockquote|a|button|td)\b([^>]*)>([\s\S]*?)<\/\6>/gi;

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(bodyHtml)) !== null) {
    if (rawBlocks.length >= 280) break;

    // Container open/close (<form>, <center>)
    if (match[2]) {
      const closing = match[1] === "/";
      const cTag = match[2].toLowerCase();
      const cAttrs = match[3] ?? "";
      if (cTag === "center") {
        if (closing) flushButtons();
        inCenter = !closing;
      } else if (cTag === "form") {
        if (closing) {
          flushButtons();
          activeFormId = null;
        } else {
          const actionRaw = getAttr(cAttrs, "action") || baseUrl;
          const action = resolveHref(actionRaw, baseUrl) ?? baseUrl;
          const method = getAttr(cAttrs, "method").toUpperCase() === "POST" ? "POST" : "GET";
          const id = nextFormId++;
          forms[id] = { id, action, method, hiddenFields: {} };
          activeFormId = id;
        }
      }
      continue;
    }

    // Void tags (<img>, <input>, <hr>)
    if (match[4]) {
      const vTag = match[4].toLowerCase();
      const vAttrs = match[5] ?? "";

      if (vTag === "hr") {
        flushButtons();
        rawBlocks.push({ kind: "hr", text: "" });
        continue;
      }

      if (vTag === "img") {
        flushButtons();
        const srcRaw = getAttr(vAttrs, "src") || getAttr(vAttrs, "data-src");
        const resolved = resolveHref(srcRaw, baseUrl);
        if (!resolved || seenImages.has(resolved)) continue;
        if (shieldsEnabled && isTrackerUrl(resolved)) {
          blockedTrackers++;
          continue;
        }
        const wAttr = Number.parseInt(getAttr(vAttrs, "width"), 10);
        const hAttr = Number.parseInt(getAttr(vAttrs, "height"), 10);
        if ((wAttr > 0 && wAttr <= 2) || (hAttr > 0 && hAttr <= 2)) continue; // skip 1x1 tracking pixels

        seenImages.add(resolved);
        const alt = cleanText(getAttr(vAttrs, "alt")) || "Imagem";
        rawBlocks.push({ kind: "image", text: alt, imgSrc: resolved, imgAlt: alt, centered: inCenter });
        continue;
      }

      if (vTag === "input") {
        const type = (getAttr(vAttrs, "type") || "text").toLowerCase();
        const name = getAttr(vAttrs, "name");
        const value = getAttr(vAttrs, "value");
        const placeholder = getAttr(vAttrs, "placeholder") || getAttr(vAttrs, "title") || getAttr(vAttrs, "aria-label");

        if (type === "hidden") {
          if (activeFormId && name && forms[activeFormId]) {
            forms[activeFormId]!.hiddenFields[name] = value;
          }
          continue;
        }

        if (type === "submit" || type === "button") {
          const formId = activeFormId ?? 0;
          const label = cleanText(value) || "Enviar";
          pendingButtons.push({ label, formId, name: name || undefined, value: value || undefined });
          continue;
        }

        if (type === "text" || type === "search" || type === "email" || type === "url" || type === "") {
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
            centered: inCenter,
          });
        }
        continue;
      }
      continue;
    }

    // Paired semantic tags
    const tag = (match[6] ?? "").toLowerCase();
    const attrs = match[7] ?? "";
    const inner = match[8] ?? "";

    if (tag === "button") {
      const label = cleanText(inner) || "Botao";
      const formId = activeFormId ?? 0;
      pendingButtons.push({ label, formId });
      continue;
    }

    flushButtons();

    if (tag === "a") {
      const hrefRaw = getAttr(attrs, "href");
      const resolved = resolveHref(hrefRaw, baseUrl);
      if (!resolved) continue;
      if (shieldsEnabled && isTrackerUrl(resolved)) {
        blockedTrackers++;
        continue;
      }
      const label = cleanText(inner);
      if (!label || label.length < 2) continue;
      const key = `${label}|${resolved}`;
      if (seenLinkKeys.has(key)) continue;
      seenLinkKeys.add(key);

      const idx = links.length + 1;
      links.push({ index: idx, text: label, href: resolved });
      rawBlocks.push({ kind: "link", text: label, href: resolved, linkIndex: idx });
      continue;
    }

    const text = cleanText(inner);
    if (!text) continue;

    if (tag === "td") {
      // Extract clickable link inside table cell (e.g. DuckDuckGo Lite / Hacker News)
      const innerLink = inner.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (innerLink) {
        const resolved = resolveHref(innerLink[1]!, baseUrl);
        const label = cleanText(innerLink[2]!);
        if (resolved && label.length >= 2 && !(shieldsEnabled && isTrackerUrl(resolved))) {
          const key = `${label}|${resolved}`;
          if (!seenLinkKeys.has(key)) {
            seenLinkKeys.add(key);
            const idx = links.length + 1;
            links.push({ index: idx, text: label, href: resolved });
            rawBlocks.push({ kind: "link", text: label, href: resolved, linkIndex: idx });
          }
        }
        continue;
      }
      // Otherwise capture descriptive snippet text (>= 20 chars)
      if (text.length >= 20) {
        rawBlocks.push({ kind: "text", text });
      }
      continue;
    }

    if (tag === "h1") {
      rawBlocks.push({ kind: "h1", text, centered: inCenter });
    } else if (tag === "h2" || tag === "h3") {
      rawBlocks.push({ kind: "h2", text, centered: inCenter });
    } else if (tag === "li") {
      rawBlocks.push({ kind: "bullet", text });
      const innerLink = inner.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (innerLink) {
        const resolved = resolveHref(innerLink[1]!, baseUrl);
        const label = cleanText(innerLink[2]!);
        if (resolved && label && !(shieldsEnabled && isTrackerUrl(resolved))) {
          const key = `${label}|${resolved}`;
          if (!seenLinkKeys.has(key)) {
            seenLinkKeys.add(key);
            const idx = links.length + 1;
            links.push({ index: idx, text: label, href: resolved });
            rawBlocks.push({ kind: "link", text: label, href: resolved, linkIndex: idx });
          }
        }
      }
    } else if (tag === "pre") {
      rawBlocks.push({ kind: "code", text });
    } else {
      rawBlocks.push({ kind: "text", text, centered: inCenter });
    }
  }

  flushButtons();

  let blocks = compactShortLinksToNav(rawBlocks);

  if (blocks.length === 0) {
    const plain = sanitizeTerminalText(decodeHtmlEntities(bodyHtml.replace(/<[^>]+>/g, "\n")));
    for (const line of plain.split("\n")) {
      const t = line.trim();
      if (t) blocks.push({ kind: "text", text: t });
      if (blocks.length >= 200) break;
    }
  }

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
