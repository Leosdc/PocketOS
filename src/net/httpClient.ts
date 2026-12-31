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

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB fail-safe limit
const DEFAULT_TIMEOUT_MS = 10_000;

export function sanitizeTerminalText(text: string): string {
  // Strip ANSI escape sequences and dangerous control chars (keep \n and \t)
  return text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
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
    const parsed = new URL(input);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Protocolo bloqueado por seguranca: ${parsed.protocol}`);
    }
    return parsed.toString();
  }

  // Domain-like input (no spaces and has a dot or is localhost)
  if (!/\s/.test(input) && (input.includes(".") || input.startsWith("localhost"))) {
    const candidate = `https://${input}`;
    const parsed = new URL(candidate);
    return parsed.toString();
  }

  // Treat as web search via DuckDuckGo Lite
  return `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(input)}`;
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
      "User-Agent": "PocketBrave/1.0 (PocketOS Debian; Terminal; Shields-ON)",
      Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
    },
  });

  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  let body = "";
  let truncated = false;

  if ((options.method ?? "GET") !== "HEAD" && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          truncated = true;
          const allowed = value.subarray(0, Math.max(0, value.byteLength - (totalBytes - MAX_BODY_BYTES)));
          body += decoder.decode(allowed, { stream: false });
          await reader.cancel().catch(() => undefined);
          break;
        }
        body += decoder.decode(value, { stream: true });
      }
    }
    if (!truncated) body += decoder.decode();
  }

  return {
    url: response.url || url,
    status: response.status,
    statusText: response.statusText,
    contentType: headers["content-type"] ?? "text/plain",
    headers,
    body,
    elapsedMs: Date.now() - startedAt,
    truncated,
  };
}
