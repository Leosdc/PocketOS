import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeUserUrl, sanitizeTerminalText } from "../src/net/httpClient.js";
import { parseHtmlToDocument } from "../src/net/htmlReader.js";

describe("PocketBrave HTTP & Shields HTML Parser", () => {
  it("normalizes domains, search queries and blocks unsafe protocols", () => {
    assert.equal(normalizeUserUrl("debian.org"), "https://debian.org/");
    assert.equal(normalizeUserUrl("https://example.com/test"), "https://example.com/test");
    assert.equal(normalizeUserUrl("pocket://home"), "pocket://home");
    assert.match(normalizeUserUrl("linux debian terminal"), /^https:\/\/lite\.duckduckgo\.com\/lite\/\?q=/);
    assert.throws(() => normalizeUserUrl("file:///C:/Windows/win.ini"), /Protocolo bloqueado/);
    assert.throws(() => normalizeUserUrl("javascript:alert(1)"), /Protocolo bloqueado/);
  });

  it("strips ANSI escape sequences to prevent terminal escape injection", () => {
    const hostile = "Hello \x1b[31mRED\x1b[0m \x1b]0;evil-title\x07World";
    assert.equal(sanitizeTerminalText(hostile), "Hello RED World");
  });

  it("parses HTML into blocks, resolves links and blocks scripts/trackers with Shields ON", () => {
    const html = `
      <html>
        <head>
          <title>Debian &amp; PocketOS</title>
          <script src="https://www.googletagmanager.com/gtag.js"></script>
          <script>alert('xss')</script>
        </head>
        <body>
          <h1>Welcome to Debian</h1>
          <p>The universal operating system.</p>
          <a href="/downloads">Download Now</a>
          <a href="https://doubleclick.net/ad">Ad Tracker</a>
        </body>
      </html>
    `;

    const doc = parseHtmlToDocument(html, "https://www.debian.org", true);
    assert.equal(doc.title, "Debian & PocketOS");
    assert.equal(doc.blockedScripts, 2);
    assert.ok(doc.blockedTrackers >= 2);
    assert.equal(doc.links.length, 1);
    assert.equal(doc.links[0]?.href, "https://www.debian.org/downloads");
    assert.equal(doc.links[0]?.text, "Download Now");
  });
});
