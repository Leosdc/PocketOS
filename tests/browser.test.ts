import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateSync } from "node:zlib";
import { decodeResponseBytes, normalizeUserUrl, sanitizeTerminalText } from "../src/net/httpClient.js";
import { parseHtmlToDocument } from "../src/net/htmlReader.js";
import { decodePng, renderImageToHalfBlocks } from "../src/net/imageRenderer.js";

function makeMinimal2x2Png(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4); // decoder does not require CRC check
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); // width=2
  ihdr.writeUInt32BE(2, 4); // height=2
  ihdr[8] = 8; // bitDepth=8
  ihdr[9] = 6; // colorType=RGBA
  // 2 rows: filter byte 0 + 2 RGBA pixels each (top red, bottom blue)
  const raw = Buffer.from([
    0, 255, 0, 0, 255, 255, 0, 0, 255,
    0, 0, 0, 255, 255, 0, 0, 255, 255,
  ]);
  const idat = deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

describe("PocketBrave HTTP & Shields HTML Parser", () => {
  it("normalizes domains, search queries and blocks unsafe protocols", () => {
    assert.equal(normalizeUserUrl("debian.org"), "https://debian.org/");
    assert.equal(normalizeUserUrl("https://example.com/test"), "https://example.com/test");
    assert.equal(normalizeUserUrl("pocket://home"), "pocket://home");
    assert.equal(
      normalizeUserUrl("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.letras.mus.br%2Fteste"),
      "https://www.letras.mus.br/teste",
    );
    assert.match(normalizeUserUrl("linux debian terminal"), /^https:\/\/lite\.duckduckgo\.com\/lite\/\?q=/);
    assert.throws(() => normalizeUserUrl("file:///C:/Windows/win.ini"), /Protocolo bloqueado/);
    assert.throws(() => normalizeUserUrl("javascript:alert(1)"), /Protocolo bloqueado/);
  });

  it("decodes ISO-8859-1 responses cleanly without replacement glyphs", () => {
    const latin1Bytes = Buffer.from("Pesquisa avançada e Soluções empresariais", "latin1");
    const decoded = decodeResponseBytes(latin1Bytes, "text/html; charset=ISO-8859-1");
    assert.equal(decoded, "Pesquisa avançada e Soluções empresariais");
  });

  it("strips ANSI escape sequences to prevent terminal escape injection", () => {
    const hostile = "Hello \x1b[31mRED\x1b[0m \x1b]0;evil-title\x07World";
    assert.equal(sanitizeTerminalText(hostile), "Hello RED World");
  });

  it("decodes PNG and renders TrueColor 24-bit half-block cells", () => {
    const png = makeMinimal2x2Png();
    const img = decodePng(png);
    assert.ok(img);
    assert.equal(img.width, 2);
    assert.equal(img.height, 2);

    const rendered = renderImageToHalfBlocks(img, 10, 4, "#000000");
    assert.equal(rendered.rows, 1);
    assert.equal(rendered.cols, 2);
    assert.equal(rendered.cells[0]?.[0]?.fg, "#ff0000");
    assert.equal(rendered.cells[0]?.[0]?.bg, "#0000ff");
  });

  it("parses HTML into blocks, images, interactive forms, navbars and blocks trackers", () => {
    const html = `
      <html>
        <head>
          <title>Google</title>
          <script src="https://www.googletagmanager.com/gtag.js"></script>
          <script>alert('xss')</script>
        </head>
        <body>
          <a href="/mail">Gmail</a>
          <a href="/imghp">Imagens</a>
          <center>
            <img src="/images/logo.png" alt="Google" width="272" height="92" />
            <form action="/search" method="GET">
              <input type="hidden" name="hl" value="pt-BR" />
              <input type="text" name="q" title="Pesquisar" />
              <input type="submit" value="Pesquisa Google" />
            </form>
          </center>
          <a href="https://doubleclick.net/ad">Ad Tracker</a>
        </body>
      </html>
    `;

    const doc = parseHtmlToDocument(html, "https://www.google.com", true);
    assert.equal(doc.title, "Google");
    assert.equal(doc.blockedScripts, 2);
    assert.ok(doc.blockedTrackers >= 2);
    assert.ok(doc.blocks.some((b) => b.kind === "nav" && b.navLinks?.length === 2));
    assert.ok(doc.blocks.some((b) => b.kind === "image" && b.imgSrc === "https://www.google.com/images/logo.png"));
    assert.ok(doc.blocks.some((b) => b.kind === "input" && b.inputName === "q"));
    assert.ok(doc.blocks.some((b) => b.kind === "buttons" && b.buttons?.[0]?.label === "Pesquisa Google"));
    assert.equal(doc.forms[1]?.hiddenFields.hl, "pt-BR");
  });

  it("extracts nested links and images inside <p>, <div> and <span> cleanly", () => {
    const html = `
      <body>
        <article>
          <p>Leia sobre <a href="/wiki/Linux"><span>Linux Kernel</span></a> agora!</p>
          <div class="hero"><a href="/galeria"><img data-src="//upload.wikimedia.org/logo.png" alt="Tux" width="120" height="120" /></a></div>
        </article>
      </body>
    `;
    const doc = parseHtmlToDocument(html, "https://pt.wikipedia.org/wiki/Debian", true);
    assert.ok(doc.links.some((l) => l.href === "https://pt.wikipedia.org/wiki/Linux" && l.text === "Linux Kernel"));
    assert.ok(doc.blocks.some((b) => b.kind === "image" && b.imgSrc === "https://upload.wikimedia.org/logo.png"));
  });
});
