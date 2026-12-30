import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import test from "node:test";

import { toBrazilian } from "../extension/engine/brazilian.js";
import { BRAZILIAN_WORDS } from "../extension/engine/brazilian_words.js";
import { createEngine, splitText } from "../extension/engine/engine.js";
import { createBackgroundEngine, createEngineClient, serveEngine } from "../extension/engine/engine_port.js";
import { LANGUAGES, getLanguageLabel, guessLanguage } from "../extension/engine/languages.js";
import { MODELS_URL } from "../extension/engine/models.js";
import { createModelStore } from "../extension/engine/model_store.js";
import {
  findChangedPart,
  findPart,
  locateWord,
  lowerCapitals,
  markWord,
  readMarkedTranslation,
  readQuotedWord
} from "../extension/engine/word_context.js";
import { translateSelectionLocally } from "../extension/service_logic.js";

// Stands in for the WebAssembly worker: `answer` maps a text to its translation.
function createFakeWorker(answer) {
  const calls = [];
  const createWorker = () => {
    const listeners = {};
    return {
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      },
      terminate: () => calls.push(["terminate"]),
      postMessage({ id, action, texts }) {
        calls.push([action, ...(texts || []).map(({ text }) => text)]);
        queueMicrotask(() => {
          try {
            listeners.message({ data: { id, result: texts?.map(({ text }) => answer(text)) } });
          } catch (error) {
            listeners.message({ data: { id, error: error.message } });
          }
        });
      }
    };
  };
  return { calls, createWorker };
}

function createFakeStore(downloaded = true) {
  const requested = [];
  return {
    requested,
    isDownloaded: async () => downloaded,
    async get(language) {
      requested.push(language);
      return [new ArrayBuffer(1)];
    }
  };
}

test("a word is translated in the meaning it has in its sentence", async () => {
  const { createWorker } = createFakeWorker((text) => ({
    "He sat on the <b>bank</b> of the river.": "S-a aşezat pe <b>malul</b> râului."
  })[text] || "");
  const engine = createEngine({ store: createFakeStore(), createWorker });
  const result = await engine.translate({
    text: "bank", sentence: "He sat on the bank of the river.", start: 14, language: "ro"
  });
  assert.equal(result.translation, "malul");
  // The model's old cedilla letters are corrected.
  assert.equal(result.sentence.text, "S-a așezat pe malul râului.");
  assert.deepEqual(result.sentence.parts, [{ start: 14, end: 19 }]);
});

test("without a marked word, only a word the sentence really uses is shown", async () => {
  const run = (answers, language = "ja") => createEngine({
    store: createFakeStore(),
    createWorker: createFakeWorker((text) => answers[text] ?? "").createWorker
  }).translate({ text: "bank", sentence: "The bank flooded.", start: 4, language });

  const quoted = await run({
    "The <b>bank</b> flooded.": "<b></b>川の岸が浸水した。",
    "The “bank” flooded.": "川の「岸」が浸水した。",
    bank: "銀行"
  });
  assert.equal(quoted.translation, "岸");
  assert.deepEqual(quoted.sentence.parts, [{ start: 2, end: 3 }]);

  const unknown = await run({
    "The <b>bank</b> flooded.": "<b></b>川べりが浸水した。",
    "The “bank” flooded.": "「銀行」が浸水した。",
    bank: "銀行"
  });
  assert.deepEqual(unknown, { translation: "川べりが浸水した。" });
});

test("a word is found by what changes when other words take its place", async () => {
  const engine = createEngine({
    store: createFakeStore(),
    createWorker: createFakeWorker((text) => ({
      "I need a <b>receipt</b> for this.": "<b></b>これには領収書が必要です。",
      "I need a “receipt” for this.": "これには「レシート」が必要です。",
      receipt: "領収証",
      "I need a Zorp for this.": "これにはZorpが必要です。",
      "I need a thing for this.": "これには物が必要です。",
      "I need a went for this.": "このために行った。",
      "I need a big for this.": "これには大きなものが必要です。"
    })[text] ?? "").createWorker
  });
  const result = await engine.translate({
    text: "receipt", sentence: "I need a receipt for this.", start: 9, language: "ja"
  });
  assert.equal(result.translation, "領収書");
  assert.deepEqual(result.sentence.parts, [{ start: 4, end: 7 }]);
});

test("a change of many words is not taken for one word", () => {
  assert.equal(findChangedPart("彼女は喫煙をやめた。", ["猫がいる。"], "ja"), null);
  assert.equal(findChangedPart("Es regnet.", ["Es regnet."], "de"), null);
  // The endings of a Japanese verb belong to it.
  const { start, end } = findChangedPart("報告書は主なリスクを概説している。", ["報告書は主なリスクを見る。"], "ja");
  assert.equal("報告書は主なリスクを概説している。".slice(start, end), "概説している");
});

test("marked words are read from the engine's output", () => {
  const read = (html) => {
    const { text, word } = readMarkedTranslation(html);
    return [text, word];
  };
  assert.deepEqual(read("Sie <b>lehnte</b> es <b>ab.</b>"), ["Sie lehnte es ab.", "lehnte … ab"]);
  // The tag often lands on the punctuation after the word.
  assert.deepEqual(read("Are o minte ascuțită<b>.</b>"), ["Are o minte ascuțită.", "ascuțită"]);
  assert.deepEqual(read("<b></b>Nimic."), ["Nimic.", ""]);
  assert.deepEqual(read("a &lt; <b>b &amp; c</b>"), ["a < b & c", "b & c"]);
});

test("page text cannot add markup to the marked sentence", () => {
  assert.equal(markWord("a <b> & x", "x", 8), "a &lt;b&gt; &amp; <b>x</b>");
});

test("the selected word is found where it was selected", () => {
  const sentence = "The left bank and the right bank.";
  assert.equal(locateWord(sentence, "bank", 28), 28);
  assert.equal(locateWord(sentence, "bank", 3), 9);
  assert.equal(locateWord(sentence, "shore", 0), -1);
  assert.equal(locateWord("bank", "bank", 0), -1);
  assert.equal(locateWord(`${"long ".repeat(200)}bank`, "bank", 0), -1);
});

test("text in capitals is translated in normal letters", async () => {
  assert.equal(lowerCapitals("WARNING: DO NOT ENTER. I AM NOT SURE. Stay calm."),
    "Warning: do not enter. I am not sure. Stay calm.");
  assert.equal(lowerCapitals("NASA"), "NASA");
  assert.equal(lowerCapitals("The NASA and ESA teams met."), "The NASA and ESA teams met.");

  const { calls, createWorker } = createFakeWorker(() => "Nu <b>intrați</b>.");
  const engine = createEngine({ store: createFakeStore(), createWorker });
  await engine.translate({ text: "ENTER", sentence: "PLEASE DO NOT ENTER.", start: 14, language: "ro" });
  assert.deepEqual(calls.at(-1), ["translate", "Please do not <b>enter</b>."]);
});

test("European Portuguese words become Brazilian, with the right article", () => {
  assert.equal(toBrazilian("Ela deixou o telemóvel na casa de banho.").text, "Ela deixou o celular no banheiro.");
  assert.equal(toBrazilian("A paragem de autocarro é nova. O ECRÃ").text, "A parada de ônibus é nova. A TELA");
  // Not inside another word, and Brazilian texts stay as they are.
  const same = "Os telemóveis-bomba e o ônibus. O registrofone.";
  assert.equal(toBrazilian(same).text, same);
});

test("actions are written the Brazilian way", () => {
  assert.equal(toBrazilian("Estamos a construir e ela estava a ver.").text, "Estamos construindo e ela estava vendo.");
  const same = "Onde está a mulher? Está a par. Está a rir-se. Começou a chorar.";
  assert.equal(toBrazilian(same).text, same);
});

test("the selected word stays marked when words around it change", () => {
  const marked = (text, word) => {
    const start = text.indexOf(word);
    const result = toBrazilian(text, [{ start, end: start + word.length }]);
    return result.parts.map(({ start, end }) => result.text.slice(start, end)).join("|");
  };
  assert.equal(marked("Toque no ecrã do telemóvel.", "ecrã"), "tela");
  assert.equal(marked("Toque no ecrã do telemóvel.", "no ecrã"), "na tela");
  assert.equal(marked("Toque no ecrã do telemóvel.", "telemóvel"), "celular");
  assert.equal(marked("O autocarro chegou tarde.", "tarde"), "tarde");
  assert.equal(marked("Está na casa de banho.", "casa de banho"), "banheiro");
  // Phrases with more than the selected word.
  assert.equal(marked("A casa de banho está suja.", "casa de banho"), "banheiro");
  assert.equal(marked("A casa de banho está suja.", "suja"), "sujo");
  assert.equal(marked("A casa de banho está suja.", "está"), "está");
  assert.equal(marked("Perdeu a carta de condução.", "condução"), "motorista");
  assert.equal(marked("O bebé está a chorar muito.", "a chorar"), "chorando");
  assert.equal(marked("O bebé está a chorar muito.", "chorar"), "chorando");
  assert.equal(marked("O bebé está a chorar muito.", "muito"), "muito");
});

test("no Brazilian word is replaced again", () => {
  for (const [from, to] of Object.entries(BRAZILIAN_WORDS)) {
    assert.equal(toBrazilian(from).text, to);
    assert.equal(toBrazilian(to).text, to);
  }
});

test("only Portuguese is changed, and not for people in Portugal", async () => {
  const run = async (language, isBrazilian) => {
    const { createWorker } = createFakeWorker((text) => text.includes("<b>") ? "O <b>autocarro</b> parou." : "O autocarro parou.");
    const engine = createEngine({ store: createFakeStore(), createWorker, isBrazilian });
    const word = await engine.translate({ text: "bus", sentence: "The bus stopped.", start: 4, language });
    const text = await engine.translate({ text: "The bus stopped.", language });
    return [word.translation, word.sentence.text, text.translation];
  };
  assert.deepEqual(await run("pt", true), ["ônibus", "O ônibus parou.", "O ônibus parou."]);
  assert.deepEqual(await run("pt", false), ["autocarro", "O autocarro parou.", "O autocarro parou."]);
  assert.deepEqual(await run("gl", true), ["autocarro", "O autocarro parou.", "O autocarro parou."]);
});

test("a word counts only when it is not part of another one", () => {
  assert.deepEqual(findPart("Primăvara vine primăvara.", "vine"), { start: 10, end: 14 });
  assert.equal(findPart("Bancherul vine.", "banc"), null);
  assert.deepEqual(findPart("彼は右折した。", "右"), { start: 2, end: 3 });
  assert.equal(findPart("anything", ""), null);
  assert.equal(readQuotedWord("他“拒绝了”报价"), "拒绝了");
});

test("long text is translated piece by piece and nothing is lost", async () => {
  const text = Array.from({ length: 40 }, (_, index) => `This is sentence number ${index}.`).join(" ");
  assert.equal(splitText(text).join(" "), text);
  assert.ok(splitText(text).every((piece) => piece.length <= 400));

  const { createWorker } = createFakeWorker((piece) => piece.toUpperCase());
  const partials = [];
  const engine = createEngine({ store: createFakeStore(), createWorker });
  const result = await engine.translate({ text, language: "de" }, { onPartial: (part) => partials.push(part) });
  assert.equal(result.translation, text.toUpperCase());
  assert.equal(partials.length, splitText(text).length - 1);
  assert.ok(result.translation.startsWith(partials[0]));
});

test("the engine loads a language once and recovers after a crash", async () => {
  let broken = true;
  const store = createFakeStore();
  const { calls, createWorker } = createFakeWorker((text) => {
    if (text === "boom" && broken) {
      throw new Error("memory access out of bounds");
    }
    return text;
  });
  const engine = createEngine({ store, createWorker });
  await engine.translate({ text: "one", language: "de" });
  await engine.translate({ text: "two", language: "de" });
  assert.deepEqual(store.requested, ["de"]);

  await assert.rejects(engine.translate({ text: "boom", language: "de" }), /out of bounds/);
  assert.ok(calls.some(([action]) => action === "terminate"));
  broken = false;
  assert.equal((await engine.translate({ text: "boom", language: "de" })).translation, "boom");
  assert.deepEqual(store.requested, ["de", "de"]);
});

test("preparing never starts a download", async () => {
  const store = createFakeStore(false);
  const engine = createEngine({ store, createWorker: createFakeWorker(String).createWorker });
  await engine.prepare("de");
  assert.deepEqual(store.requested, []);
});

function createFakeCaches() {
  const entries = new Map();
  return {
    entries,
    open: async () => ({
      match: async (url) => entries.has(url) ? new Response(entries.get(url)) : undefined,
      put: async (url, response) => entries.set(url, await response.arrayBuffer()),
      delete: async (url) => entries.delete(url),
      keys: async () => [...entries.keys()].map((url) => ({ url }))
    })
  };
}

function createFakeModel(content) {
  const packed = gzipSync(content);
  return {
    packed,
    file: {
      path: `${content}.gz`,
      download: packed.length,
      size: content.length,
      sha256: createHash("sha256").update(content).digest("hex")
    }
  };
}

test("a language is downloaded once, checked and then used offline", async () => {
  const parts = ["model", "lexicon", "vocabulary"].map(createFakeModel);
  const caches = createFakeCaches();
  caches.entries.set("https://old.example/model.gz", new ArrayBuffer(1));
  const requests = [];
  const store = createModelStore({
    models: { de: parts.map(({ file }) => file) },
    caches,
    fetch: async (url) => {
      requests.push(url);
      return new Response(parts.find(({ file }) => url === `${MODELS_URL}/${file.path}`).packed);
    }
  });
  assert.equal(await store.isDownloaded("de"), false);

  const progress = [];
  const [first, second] = await Promise.all([
    store.get("de", (step) => progress.push(step)),
    store.get("de")
  ]);
  assert.deepEqual(first.map((data) => Buffer.from(data).toString()), ["model", "lexicon", "vocabulary"]);
  assert.equal(second.length, 3);
  assert.equal(requests.length, 3);
  const { loaded, total } = progress.at(-1);
  assert.equal(loaded, total);

  assert.equal(await store.isDownloaded("de"), true);
  await store.get("de");
  assert.equal(requests.length, 3);
  // Models of an older version do not pile up.
  assert.equal(caches.entries.has("https://old.example/model.gz"), false);
});

test("a damaged or failed download is reported and not kept", async () => {
  const { file, packed } = createFakeModel("model");
  const caches = createFakeCaches();
  const run = (fetch, sha256 = file.sha256) => createModelStore({
    models: { de: [{ ...file, sha256 }] }, caches, fetch
  }).get("de");

  await assert.rejects(run(async () => new Response(packed), "0".repeat(64)), { code: "DOWNLOAD_DAMAGED" });
  await assert.rejects(run(async () => new Response("", { status: 404 })), { code: "DOWNLOAD_FAILED" });
  await assert.rejects(run(async () => new Response(packed.subarray(0, 12))), { code: "DOWNLOAD_FAILED" });
  await assert.rejects(run(async () => {
    throw new TypeError("offline");
  }), { code: "DOWNLOAD_FAILED" });
  assert.equal(caches.entries.size, 0);
  await assert.rejects(createModelStore({ caches }).get("xx"), { code: "UNSUPPORTED_LANGUAGE" });
});

function createPortPair() {
  const side = () => ({ message: [], disconnect: [] });
  const [a, b] = [side(), side()];
  const port = (own, other) => ({
    onMessage: { addListener: (fn) => own.message.push(fn) },
    onDisconnect: { addListener: (fn) => own.disconnect.push(fn) },
    postMessage: (message) => queueMicrotask(() => other.message.forEach((fn) => fn(message))),
    disconnect: () => other.disconnect.forEach((fn) => fn())
  });
  return [port(a, b), port(b, a)];
}

function createFakeExtension(engine) {
  const created = [];
  return {
    created,
    chrome: {
      runtime: {
        getURL: (path) => `chrome-extension://id/${path}`,
        getContexts: async () => created,
        connect() {
          const [client, server] = createPortPair();
          serveEngine(server, engine);
          return client;
        }
      },
      offscreen: { createDocument: async (options) => created.push(options) }
    }
  };
}

test("the extension talks to the engine over a port", async () => {
  const engine = {
    async translate({ text, language }, { onProgress, onPartial }) {
      if (language === "xx") {
        throw Object.assign(new Error("no"), { code: "DOWNLOAD_FAILED" });
      }
      onProgress({ loaded: 1, total: 2 });
      onPartial("Gu");
      return { translation: `Guten ${text}` };
    }
  };
  const { chrome, created } = createFakeExtension(engine);
  const client = createEngineClient({ chrome });
  const seen = [];
  const options = {
    engine: client,
    targetLang: "de",
    onProgress: ({ loaded, total }) => seen.push([loaded, total]),
    onPartial: (text) => seen.push(text)
  };
  const message = { type: "TRANSLATE_SELECTION", text: " Tag " };
  assert.deepEqual(await translateSelectionLocally(message, options), { ok: true, translation: "Guten Tag" });
  assert.deepEqual(seen, [[1, 2], "Gu"]);

  const failed = await translateSelectionLocally(message, { ...options, targetLang: "xx" });
  assert.equal(failed.errorCode, "DOWNLOAD_FAILED");
  assert.match(failed.message, /internet connection/);
  assert.equal(created.length, 1);

  const long = await translateSelectionLocally({ ...message, text: "a".repeat(10_001) }, options);
  assert.equal(long.errorCode, "TEXT_TOO_LARGE");
});

test("without offscreen documents the background page runs the engine itself", async () => {
  const listeners = [];
  const chrome = {
    runtime: {
      id: "me",
      getURL: (path) => `moz-extension://id/${path}`,
      onConnect: { addListener: (listener) => listeners.push(listener) }
    }
  };
  const engine = { translate: async ({ text }) => ({ translation: text.toUpperCase() }) };
  const client = createBackgroundEngine(engine, { chrome });
  assert.deepEqual(await client.translate({ text: "hi", language: "de" }),
    { id: 1, type: "result", ok: true, translation: "HI" });

  // Other pages of the extension may connect; web pages may not.
  const connectFrom = (sender) => {
    let served = false;
    const event = { addListener: () => { served = true; } };
    listeners[0]({ name: "translation-engine", sender, onMessage: event, onDisconnect: event });
    return served;
  };
  assert.equal(connectFrom({ id: "me", url: "moz-extension://id/welcome.html" }), true);
  assert.equal(connectFrom({ id: "me", url: "https://example.com/" }), false);
  assert.equal(connectFrom({ id: "other", url: "moz-extension://id/welcome.html" }), false);
});

test("languages have names and the browser's language is found", () => {
  assert.ok(LANGUAGES.length >= 50);
  assert.equal(getLanguageLabel("ro"), "română (Romanian)");
  assert.equal(guessLanguage(["ro-RO"]), "ro");
  assert.equal(guessLanguage(["en-US", "pt-BR"]), "pt");
  assert.equal(guessLanguage(["zh-TW"]), "zh-Hant");
  assert.equal(guessLanguage(["zh-CN"]), "zh-Hans");
  assert.equal(guessLanguage(["no"]), "nb");
  assert.equal(guessLanguage(["en-US", "not a tag"]), "");
});
