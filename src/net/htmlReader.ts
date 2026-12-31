import { sanitizeTerminalText } from "./httpClient.js";

export interface PageBlock {
  kind: "h1" | "h2" | "text" | "link" | "bullet" | "code" | "hr";
  text: string;
  href?: string;
  linkIndex?: number;
}

export interface ParsedPage {
  title: string;
  url: string;
  blocks: PageBlock[];
  links: { index: number; text: string; href: string }[];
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
  };
  return input
    .replace(/&[a-zA-Z0-9#]+;/g, (entity) => {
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

function resolveHref(href: string, baseUrl: string): string | null {
  const clean = decodeHtmlEntities(href.trim());
  if (!clean || clean.startsWith("#") || clean.startsWith("javascript:") || clean.startsWith("mailto:")) {
    return null;
  }
  try {
    const resolved = new URL(clean, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function isTrackerUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return TRACKER_DOMAINS.some((d) => lower.includes(d));
}

export function parseHtmlToDocument(
  html: string,
  baseUrl: string,
  shieldsEnabled = true,
): ParsedPage {
  let blockedScripts = 0;
  let blockedTrackers = 0;

  let source = html;

  // Extract <title>
  const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? cleanText(titleMatch[1]!) || baseUrl : baseUrl;

  // Brave Shields: strip scripts, iframes, noscript, style, svg
  source = source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => {
    blockedScripts++;
    if (isTrackerUrl(m)) blockedTrackers++;
    return "";
  });
  source = source.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, (m) => {
    if (shieldsEnabled) blockedTrackers++;
    return "";
  });
  source = source.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  source = source.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "");
  source = source.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "");
  source = source.replace(/<!--[\s\S]*?-->/g, "");

  // Extract body if present
  const bodyMatch = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1]! : source;

  const blocks: PageBlock[] = [];
  const links: { index: number; text: string; href: string }[] = [];
  const seenLinkKeys = new Set<string>();

  // Walk major semantic elements in document order
  const tokenRe =
    /<(h1|h2|h3|p|li|pre|blockquote|hr|a)\b([^>]*)>([\s\S]*?)<\/\1>|<hr\b[^>]*\/?>/gi;

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(bodyHtml)) !== null) {
    if (blocks.length >= 250) break;

    const full = match[0];
    if (full.toLowerCase().startsWith("<hr")) {
      blocks.push({ kind: "hr", text: "" });
      continue;
    }

    const tag = (match[1] ?? "").toLowerCase();
    const attrs = match[2] ?? "";
    const inner = match[3] ?? "";

    if (tag === "a") {
      const hrefMatch = attrs.match(/href\s*=\s*["']([^"']+)["']/i);
      if (!hrefMatch) continue;
      const resolved = resolveHref(hrefMatch[1]!, baseUrl);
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
      blocks.push({ kind: "link", text: label, href: resolved, linkIndex: idx });
      continue;
    }

    const text = cleanText(inner);
    if (!text) continue;

    if (tag === "h1") {
      blocks.push({ kind: "h1", text });
    } else if (tag === "h2" || tag === "h3") {
      blocks.push({ kind: "h2", text });
    } else if (tag === "li") {
      blocks.push({ kind: "bullet", text });
      // Also surface link inside <li> so menus/search results are clickable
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
            blocks.push({ kind: "link", text: label, href: resolved, linkIndex: idx });
          }
        }
      }
    } else if (tag === "pre") {
      blocks.push({ kind: "code", text });
    } else {
      blocks.push({ kind: "text", text });
    }
  }

  // Fallback for plain text / JSON / minimal HTML pages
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
    blockedTrackers: shieldsEnabled ? blockedTrackers : 0,
    blockedScripts: shieldsEnabled ? blockedScripts : 0,
  };
}
