import { ThemePalette } from "../themes/themes.js";

export type SyntaxLang = "bash" | "js" | "py" | "json" | "config" | "md" | "html" | "plain";

export type TokenRole =
  | "normal"
  | "keyword"
  | "param"
  | "string"
  | "number"
  | "comment"
  | "operator"
  | "heading";

export interface HighlightSpan {
  text: string;
  role: TokenRole;
}

const BASH_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until",
  "case", "esac", "function", "return", "export", "local", "readonly", "set", "unset",
  "sudo", "echo", "cd", "exit", "source", "alias", "true", "false",
]);

const JS_KEYWORDS = new Set([
  "import", "export", "from", "default", "const", "let", "var", "function", "return",
  "if", "else", "for", "while", "switch", "case", "break", "continue", "try", "catch",
  "finally", "throw", "new", "class", "extends", "implements", "interface", "type",
  "public", "private", "protected", "readonly", "async", "await", "true", "false", "null", "undefined",
]);

const PY_KEYWORDS = new Set([
  "def", "class", "return", "import", "from", "as", "if", "elif", "else", "for", "in",
  "while", "break", "continue", "try", "except", "finally", "raise", "with", "yield",
  "lambda", "pass", "async", "await", "True", "False", "None", "and", "or", "not",
]);

export function detectLanguage(filePath: string): SyntaxLang {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() ?? lower;

  if (base.endsWith(".sh") || base.endsWith(".bash") || base.endsWith(".zsh") || base === ".bashrc" || base === ".profile") {
    return "bash";
  }
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(base)) return "js";
  if (base.endsWith(".py")) return "py";
  if (base.endsWith(".json") || base.endsWith(".jsonc")) return "json";
  if (/\.(env|ini|conf|cfg|toml|yaml|yml|service)$/.test(base) || base.startsWith(".env")) return "config";
  if (base.endsWith(".md") || base.endsWith(".markdown")) return "md";
  if (/\.(html|htm|xml|css)$/.test(base)) return "html";
  return "plain";
}

export function highlightLine(line: string, lang: SyntaxLang): HighlightSpan[] {
  if (!line) return [];

  // Markdown headings & bullets
  if (lang === "md") {
    if (/^\s*#{1,6}\s/.test(line)) return [{ text: line, role: "heading" }];
    if (/^\s*```/.test(line)) return [{ text: line, role: "comment" }];
  }

  // Config / INI / YAML / .env sections & key=value
  if (lang === "config") {
    if (/^\s*[#;]/.test(line)) return [{ text: line, role: "comment" }];
    if (/^\s*\[[^\]]+\]\s*$/.test(line)) return [{ text: line, role: "heading" }];
    const kv = line.match(/^(\s*)([A-Za-z0-9_.-]+)(\s*[:=]\s*)(.*)$/);
    if (kv) {
      const spans: HighlightSpan[] = [];
      if (kv[1]) spans.push({ text: kv[1], role: "normal" });
      spans.push({ text: kv[2]!, role: "param" });
      spans.push({ text: kv[3]!, role: "operator" });
      const rest = kv[4] ?? "";
      if (rest) spans.push(...tokenizeCode(rest, "bash"));
      return spans;
    }
  }

  if (lang === "json") {
    return tokenizeJson(line);
  }

  return tokenizeCode(line, lang);
}

function tokenizeJson(line: string): HighlightSpan[] {
  const spans: HighlightSpan[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?)|\b(true|false|null)\b|([{}\[\],:])/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(line)) !== null) {
    if (m.index > lastIdx) {
      spans.push({ text: line.slice(lastIdx, m.index), role: "normal" });
    }
    if (m[1]) {
      if (m[2]) {
        spans.push({ text: m[1], role: "param" });
        spans.push({ text: m[2], role: "operator" });
      } else {
        spans.push({ text: m[1], role: "string" });
      }
    } else if (m[3]) {
      spans.push({ text: m[3], role: "number" });
    } else if (m[4]) {
      spans.push({ text: m[4], role: "keyword" });
    } else if (m[5]) {
      spans.push({ text: m[5], role: "operator" });
    }
    lastIdx = re.lastIndex;
  }
  if (lastIdx < line.length) {
    spans.push({ text: line.slice(lastIdx), role: "normal" });
  }
  return spans;
}

function tokenizeCode(line: string, lang: SyntaxLang): HighlightSpan[] {
  const spans: HighlightSpan[] = [];
  const keywords = lang === "js" ? JS_KEYWORDS : lang === "py" ? PY_KEYWORDS : BASH_KEYWORDS;
  let i = 0;

  while (i < line.length) {
    const rest = line.slice(i);

    // Line comments (# for bash/py/config/plain, // for js)
    if ((lang !== "js" && rest.startsWith("#")) || (lang === "js" && rest.startsWith("//"))) {
      spans.push({ text: rest, role: "comment" });
      break;
    }

    // Strings ("...", '...', `...`)
    const ch = rest[0]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = 1;
      while (j < rest.length) {
        if (rest[j] === "\\" && j + 1 < rest.length) {
          j += 2;
          continue;
        }
        if (rest[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      spans.push({ text: rest.slice(0, j), role: "string" });
      i += j;
      continue;
    }

    // Shell variables: $VAR or ${VAR}
    const varMatch = rest.match(/^\$(?:\{[A-Za-z0-9_?@#*-]+\}|[A-Za-z0-9_?@#*-]+)/);
    if (varMatch) {
      spans.push({ text: varMatch[0], role: "param" });
      i += varMatch[0].length;
      continue;
    }

    // CLI flags / parameters: --flag, --key=val, -f (preceded by start or whitespace)
    if ((i === 0 || /\s/.test(line[i - 1]!)) && ch === "-") {
      const flagMatch = rest.match(/^--?[A-Za-z0-9][A-Za-z0-9_-]*/);
      if (flagMatch) {
        spans.push({ text: flagMatch[0], role: "param" });
        i += flagMatch[0].length;
        continue;
      }
    }

    // HTML/XML tag or attribute name
    if (lang === "html" && ch === "<") {
      const tagMatch = rest.match(/^<\/?[A-Za-z0-9-]+/);
      if (tagMatch) {
        spans.push({ text: tagMatch[0], role: "keyword" });
        i += tagMatch[0].length;
        continue;
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]!))) {
      const numMatch = rest.match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/);
      if (numMatch) {
        spans.push({ text: numMatch[0], role: "number" });
        i += numMatch[0].length;
        continue;
      }
    }

    // Identifiers, keywords & key= assignments
    const wordMatch = rest.match(/^[A-Za-z_][A-Za-z0-9_-]*/);
    if (wordMatch) {
      const word = wordMatch[0];
      const nextChar = rest[word.length];
      if (nextChar === "=" && rest[word.length + 1] !== "=") {
        spans.push({ text: word, role: "param" });
      } else if (keywords.has(word)) {
        spans.push({ text: word, role: "keyword" });
      } else {
        spans.push({ text: word, role: "normal" });
      }
      i += word.length;
      continue;
    }

    // Operators & punctuation
    if (/[|&;><=:{}[\]()]/.test(ch)) {
      spans.push({ text: ch, role: "operator" });
      i++;
      continue;
    }

    spans.push({ text: ch, role: "normal" });
    i++;
  }

  return spans;
}

export function styleForToken(
  role: TokenRole,
  theme: ThemePalette,
): { fg: string; bold?: boolean; dim?: boolean } {
  switch (role) {
    case "keyword":
      return { fg: theme.accent, bold: true };
    case "heading":
      return { fg: theme.accent, bold: true };
    case "param":
      return { fg: theme.warning, bold: true };
    case "string":
      return { fg: theme.success };
    case "number":
      return { fg: theme.warning };
    case "comment":
      return { fg: theme.mutedFg, dim: true };
    case "operator":
      return { fg: theme.danger };
    default:
      return { fg: theme.windowFg };
  }
}
