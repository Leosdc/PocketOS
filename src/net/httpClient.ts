export interface HttpResponseData {
  url: string;
  status: number;
  statusText: string;
  contentType: string;
  headers: Record<string, string>;
  body: string;
  elapsedMs: number;
  truncated: boolean;
}

export interface BinaryResponseData {
  url: string;
  status: number;
  contentType: string;
  data: Buffer;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB fail-safe limit
const MAX_IMAGE_BYTES = 1_500_000; // 1.5 MB per image
const DEFAULT_TIMEOUT_MS = 10_000;

export function sanitizeTerminalText(text: string): string {
  return text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

export function unwrapRedirectUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    // DuckDuckGo Lite click redirector: https://duckduckgo.com/l/?uddg=https%3A%2F%2F...
    if (parsed.hostname.endsWith("duckduckgo.com") && parsed.pathname.startsWith("/l/")) {
      const target = parsed.searchParams.get("uddg");
      if (target && /^https?:\/\//i.test(target)) return target;
    }
    // Google redirector: https://www.google.com/url?q=https://...
    if (parsed.hostname.includes("google.") && parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target)) return target;
    }
  } catch {
    // Keep original URL on parse failure
  }
  return urlStr;
}

export function normalizeUserUrl(rawInput: string): string {
  const input = rawInput.trim();
  if (!input) return "pocket://home";
  if (input.startsWith("pocket://")) return input;

  if (/^(javascript|data|vbscript|file):/i.test(input)) {
    const proto = input.slice(0, input.indexOf(":") + 1).toLowerCase();
    throw new Error(`Protocolo bloqueado por seguranca: ${proto}`);
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
    const unwrapped = unwrapRedirectUrl(input);
    const parsed = new URL(unwrapped);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Protocolo bloqueado por seguranca: ${parsed.protocol}`);
    }
    return parsed.toString();
  }

  if (!/\s/.test(input) && (input.includes(".") || input.startsWith("localhost"))) {
    const candidate = `https://${input}`;
    const parsed = new URL(candidate);
    return parsed.toString();
  }

  return `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(input)}`;
}

export function detectCharset(contentType: string, rawBytes: Buffer): string {
  const headerMatch = contentType.match(/charset\s*=\s*["']?([a-zA-Z0-9._-]+)["']?/i);
  if (headerMatch?.[1]) return headerMatch[1].toLowerCase();

  // Sniff first 2048 bytes as latin1 for <meta charset="..."> or content="...charset=..."
  const head = rawBytes.subarray(0, 2048).toString("latin1");
  const metaMatch = head.match(/charset\s*=\s*["']?([a-zA-Z0-9._-]+)["']?/i);
  if (metaMatch?.[1]) return metaMatch[1].toLowerCase();

  return "utf-8";
}

export function decodeResponseBytes(rawBytes: Buffer, contentType: string): string {
  const charset = detectCharset(contentType, rawBytes);
  try {
    const normalized = charset === "latin1" || charset === "iso-8859-1" ? "windows-1252" : charset;
    return new TextDecoder(normalized, { fatal: false }).decode(rawBytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
  }
}

async function readStreamLimited(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    if (total + value.byteLength > maxBytes) {
      const remaining = Math.max(0, maxBytes - total);
      if (remaining > 0) chunks.push(value.subarray(0, remaining));
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }

  return { buffer: Buffer.concat(chunks), truncated };
}

export async function fetchUrl(
  rawUrl: string,
  options: { method?: "GET" | "HEAD"; timeoutMs?: number } = {},
): Promise<HttpResponseData> {
  const url = normalizeUserUrl(rawUrl);
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Protocolo nao suportado: ${parsed.protocol}`);
  }

  const startedAt = Date.now();
  const response = await fetch(url, {
    method: options.method ?? "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
    },
  });

  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const contentType = headers["content-type"] ?? "text/plain";
  let body = "";
  let truncated = false;

  if ((options.method ?? "GET") !== "HEAD" && response.body) {
    const result = await readStreamLimited(response.body, MAX_BODY_BYTES);
    truncated = result.truncated;
    body = decodeResponseBytes(result.buffer, contentType);
  }

  return {
    url: response.url || url,
    status: response.status,
    statusText: response.statusText,
    contentType,
    headers,
    body,
    elapsedMs: Date.now() - startedAt,
    truncated,
  };
}

export async function fetchBinary(
  rawUrl: string,
  timeoutMs = 7000,
): Promise<BinaryResponseData> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Protocolo bloqueado: ${parsed.protocol}`);
  }

  const response = await fetch(parsed.toString(), {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "image/png,image/jpeg;q=0.9",
    },
  });

  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  const { buffer } = await readStreamLimited(response.body, MAX_IMAGE_BYTES);
  return {
    url: response.url || rawUrl,
    status: response.status,
    contentType,
    data: buffer,
  };
}
