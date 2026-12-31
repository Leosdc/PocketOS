import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectLanguage, highlightLine } from "../src/apps/syntaxHighlight.js";

describe("Editor Syntax Highlighting", () => {
  it("detects languages from file paths", () => {
    assert.equal(detectLanguage("/home/user/script.sh"), "bash");
    assert.equal(detectLanguage("/app/package.json"), "json");
    assert.equal(detectLanguage("/app/.env.local"), "config");
    assert.equal(detectLanguage("/app/index.ts"), "js");
    assert.equal(detectLanguage("/app/main.py"), "py");
    assert.equal(detectLanguage("/app/README.md"), "md");
  });

  it("highlights CLI flags, variables, strings, keywords and comments in bash", () => {
    const spans = highlightLine('sudo apt install --yes $PKG # instala', "bash");
    assert.ok(spans.some((s) => s.text === "sudo" && s.role === "keyword"));
    assert.ok(spans.some((s) => s.text === "--yes" && s.role === "param"));
    assert.ok(spans.some((s) => s.text === "$PKG" && s.role === "param"));
    assert.ok(spans.some((s) => s.text === "# instala" && s.role === "comment"));
  });

  it("highlights keys, strings, numbers and booleans in JSON", () => {
    const spans = highlightLine('  "port": 8080, "enabled": true', "json");
    assert.ok(spans.some((s) => s.text === '"port"' && s.role === "param"));
    assert.ok(spans.some((s) => s.text === "8080" && s.role === "number"));
    assert.ok(spans.some((s) => s.text === "true" && s.role === "keyword"));
  });
});
