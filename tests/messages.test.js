import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import "../extension/messages/all.js";
import { formatDue, formatInterval } from "../extension/learn_logic.js";
import { RATINGS } from "../extension/scheduler.js";
import { createContextMenuProperties } from "../extension/service_logic.js";
import { createManifest } from "../tools/manifests.js";

const { CATALOGS, pickLanguage, setLanguage, t } = globalThis.SelectionTranslatorMessages;
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const list = async (folder, end) => (await readdir(new URL(`../${folder}`, import.meta.url)))
  .filter((name) => name.endsWith(end)).map((name) => `${folder}/${name}`);

const scripts = [...await list("extension", ".js"), ...await list("android/web", ".js")]
  .filter((path) => !path.endsWith("/messages.js"));
const pages = [...await list("extension", ".html"), ...await list("android/web", ".html")];

test.afterEach(() => setLanguage({ menuLang: "en" }));

// Texts in quotes after something, with the ones joined by "+" as one.
function findTexts(source, before) {
  return [...source.replace(/" \+\s*"/g, "").matchAll(new RegExp(`${before}("(?:[^"\\\\]|\\\\.)*")`, "g"))]
    .map((match) => JSON.parse(match[1]));
}

// Texts that reach t() later, through an error, a constant or a result.
const LATER = {
  "": ["uiError\\([^,()]+,\\s*", "VocabularyError\\([^,()]+,\\s*", "\\|\\| ", "message: "],
  "extension/pdf_source.js": ["(?:SIGN_IN|ADDRESS|NEEDED|UNREACHABLE|SCANNED) =\\s*"],
  "extension/service_logic.js": ["return "],
  "android/web/overlay_logic.js": ["(?:alone|tap): "]
};

async function collectTexts() {
  const texts = RATINGS.map(({ label }) => label);
  for (const path of scripts) {
    const source = await read(path);
    texts.push(...findTexts(source, "\\bt\\(\\s*"));
    texts.push(...[...LATER[""], ...LATER[path] || []]
      .flatMap((before) => findTexts(source, before))
      // The rest are codes and settings.
      .filter((text) => /^[A-Z].*[a-z]/.test(text)));
  }
  for (const path of pages) {
    const html = (await read(path))
      .replace(/<html[^>]*>|<(script|style)[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, "")
      .replace(/<(\w+)[^>]*\slang="[^"]+"[^>]*>[\s\S]*?<\/\1>/g, "");
    const attributes = [...html.matchAll(/(?:title|placeholder|aria-label)="([^"]+)"/g)].map((match) => match[1]);
    texts.push(...[...html.split(/<[^>]+>/), ...attributes].map((text) => text.replace(/\s+/g, " ").trim()));
  }
  return [...new Set(texts)];
}

// Names, and an error that people cannot cause.
const SAME = new Set(["Selection Translator", "Codex CLI", "Claude Code", "example.com", "Unknown rating."]);
const FORMS = { ro: 3, pl: 4, ja: 1, ko: 1, vi: 1 };
const texts = (await collectTexts()).filter((text) => /\p{L}{2}/u.test(text) && !SAME.has(text));

for (const [language, catalog] of Object.entries(CATALOGS)) {
  test(`every text has a translation: ${language}`, () => {
    assert.ok(texts.length > 150, `${texts.length} texts found`);
    assert.deepEqual(texts.filter((text) => !(text in catalog)), []);
  });

  test(`no translation is left over or lost a value: ${language}`, () => {
    const known = new Set(texts);
    const names = (text) => [...new Set(text.match(/\{\w+\}/g))].sort();
    for (const [text, translation] of Object.entries(catalog)) {
      assert.ok(known.has(text), `not used: ${text}`);
      if (text.includes("|")) {
        assert.equal(translation.split("|").length, FORMS[language] || 2, text);
      }
      for (const form of translation.split("|")) {
        const missing = names(form).filter((name) => !names(text).includes(name));
        // "Ready. {label} ..." offers two forms of the language's name.
        assert.deepEqual(text.startsWith("Ready.") ? [] : missing, [], text);
        assert.equal(names(form).length, names(text.split("|")[0]).length, text);
      }
    }
  });
}

test("Romanian texts use the correct letters", () => {
  assert.doesNotMatch(Object.values(CATALOGS.ro).join(""), /[şţŞŢ]/);
});

test("the store texts exist in every language and fit", async () => {
  const locales = await readdir(new URL("../extension/_locales", import.meta.url));
  assert.deepEqual(locales.map((locale) => locale.split("_")[0]).sort(), ["en", ...Object.keys(CATALOGS)].sort());
  for (const locale of locales) {
    const messages = JSON.parse(await read(`extension/_locales/${locale}/messages.json`));
    assert.deepEqual(Object.keys(messages), ["name", "description", "action"]);
    assert.ok(messages.name.message.length <= 75, locale);
    assert.ok(messages.description.message.length <= 132, locale);
  }
});

test("the menus follow the choice, then the browser, then the target language", () => {
  assert.equal(pickLanguage({ menuLang: "en", targetLang: "ro", uiLanguage: "ro-RO" }), "en");
  assert.equal(pickLanguage({ menuLang: "ro", targetLang: "de", uiLanguage: "en-US" }), "ro");
  assert.equal(pickLanguage({ menuLang: "", targetLang: "de", uiLanguage: "ro" }), "ro");
  assert.equal(pickLanguage({ targetLang: "ro", uiLanguage: "en-US" }), "ro");
  assert.equal(pickLanguage({ targetLang: "pt", uiLanguage: "en-US" }), "pt");
  assert.equal(pickLanguage({ targetLang: "ro", uiLanguage: "pt-BR" }), "pt");
  assert.equal(pickLanguage({ targetLang: "tr", uiLanguage: "sv" }), "en");
  assert.equal(pickLanguage(), "en");
});

test("numbers get the right form", () => {
  const days = (count) => t("{count} day|{count} days", { count });
  assert.deepEqual([1, 2, 21].map(days), ["1 day", "2 days", "21 days"]);
  setLanguage({ menuLang: "ro" });
  assert.deepEqual([1, 2, 19, 20, 101].map(days), ["1 zi", "2 zile", "19 zile", "20 de zile", "101 zile"]);
  assert.equal(formatInterval(547 * 24 * 3600_000), "1,5 ani");
  assert.equal(formatInterval(45 * 24 * 3600_000), "45 de zile");
  assert.equal(formatDue({ card: {}, dueAt: 3 * 3600_000 }, 0), "De repetat peste 3 h");
});

test("each language counts in its own way", () => {
  const days = (menuLang, count) => {
    setLanguage({ menuLang });
    return t("{count} day|{count} days", { count });
  };
  assert.deepEqual([1, 2, 5, 22, 1.5].map((count) => days("pl", count)),
    ["1 dzień", "2 dni", "5 dni", "22 dni", "1,5 dnia"]);
  assert.deepEqual([1, 2].map((count) => days("ja", count)), ["1日", "2日"]);
  assert.deepEqual([0, 1, 1.5, 2].map((count) => days("pt", count)), ["0 dias", "1 dia", "1,5 dia", "2 dias"]);
  // Not translated: the English forms, whatever the language of the menus.
  assert.equal(t("{count} odd|{count} odds", { count: 1 }), "1 odd");
});

test("the pages with the popup have its texts, and content scripts load nothing more", async () => {
  const content = JSON.parse(await read("extension/manifest.json")).content_scripts[0].js;
  assert.deepEqual(content.filter((path) => path.startsWith("messages")), ["messages.js", "messages/popup.js"]);
  const popup = await read("extension/messages/popup.js");
  const shown = findTexts(await read("extension/content_ui.js"), "\\bt\\(\\s*");
  assert.ok(shown.length > 20);
  assert.deepEqual(shown.filter((text) => !SAME.has(text) && !popup.includes(JSON.stringify(text))), []);
  for (const language of Object.keys(CATALOGS)) {
    assert.ok(popup.includes(`addTexts("${language}"`), language);
  }
});

test("a text without a translation stays as it is", () => {
  setLanguage({ menuLang: "ro" });
  assert.equal(t("Something {odd} | from a program"), "Something {odd} | from a program");
  assert.equal(t("toString"), "toString");
});

test("the browser's menu is in the language of the menus", () => {
  setLanguage({ menuLang: "ro" });
  assert.equal(createContextMenuProperties("ro").title, "Tradu textul selectat în română");
});

test("the store build has no key and no permission for the native host", async () => {
  const source = JSON.parse(await read("extension/manifest.json"));
  const manifest = createManifest(source, "chrome-store");
  assert.equal("key" in manifest, false);
  assert.deepEqual(manifest.permissions, source.permissions.filter((name) => name !== "nativeMessaging"));
  // The store asks for a reason for each one.
  const reasons = await read("store/privacy-tab.md");
  for (const permission of manifest.permissions) {
    assert.ok(reasons.includes(`**${permission}**`), permission);
  }
});
