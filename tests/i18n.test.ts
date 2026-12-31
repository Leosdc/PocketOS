import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOCALE_LIST, t } from "../src/i18n/i18n.js";

describe("PocketOS i18n (PT-BR & EN-US)", () => {
  it("provides complete translations for both pt-BR and en-US", () => {
    assert.equal(LOCALE_LIST.length, 2);
    const pt = t("pt-BR");
    const en = t("en-US");
    assert.match(pt.biosBootBtn, /INICIAR POCKETOS/);
    assert.match(en.biosBootBtn, /BOOT POCKETOS/);
    assert.equal(pt.iconFiles, "Arquivos");
    assert.equal(en.iconFiles, "Files");
  });
});
