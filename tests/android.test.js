import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { getHint, HINTS } from "../android/web/overlay_logic.js";
import { readProposal } from "../android/web/proposal.js";
import { createWordsBackup } from "../android/web/words_backup.js";
import { createBackgroundEngine } from "../extension/engine/engine_port.js";
import { MODELS_URL } from "../extension/engine/models.js";
import { createVocabularyStore } from "../extension/vocabulary_store.js";
import { adaptPage, buildAndroidAssets, createPageScript } from "../tools/android-assets.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const readJava = (name) =>
  read(`android/app/src/main/java/com/alexandrule/selectiontranslator/${name}.java`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { canSaveWord } = globalThis.SelectionTranslatorContentLogic;

test("the app downloads the models from the same place as the extension", async () => {
  assert.ok((await readJava("LocalPages")).includes(`"${MODELS_URL}"`));
});

test("the app contains every file its pages ask for", async () => {
  const folder = await mkdtemp(join(tmpdir(), "android-assets-"));
  try {
    await buildAndroidAssets(folder);
    const files = (await readdir(folder, { recursive: true })).map((file) => file.replaceAll("\\", "/"));
    assert.ok(!files.some((file) => /pdfjs|page_ui|page_chrome|manifest/.test(file)));
    for (const file of files.filter((name) => /\.(js|html)$/.test(name) && !/vendor/.test(name))) {
      const text = await readFile(join(folder, file), "utf8");
      const asked = file.endsWith(".js")
        ? [...text.matchAll(/^(?:import|export)[^;]*?["'](\.[^"']+)["'];/gm)]
        : [...text.matchAll(/(?:src|href)="([^"#]+)"/g)];
      for (const [, path] of asked) {
        const { pathname } = new URL(path, `https://app/${file}`);
        // learn_page.js replaces the links to pages the app has not.
        if (!["/reader.html", "/options.html"].includes(pathname) && !path.startsWith("http")) {
          assert.ok(files.includes(pathname.slice(1)), `${file} asks for ${pathname}`);
        }
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("pages of the extension get the app's API before their own scripts", async () => {
  const html = adaptPage(await read("extension/learn.html"));
  assert.ok(html.indexOf("/app/chrome_api.js") < html.indexOf("learn.js"));
  assert.throws(() => adaptPage("<html></html>"), /no <head>/);
});

// What a web page can find.

test("the script in web pages leaves one object without secrets", async () => {
  const script = await createPageScript();
  // Nothing that translates, saves or calls the app.
  assert.doesNotMatch(script, /addJavascriptInterface|\bandroid\b\s*[.?]|BroadcastChannel|indexedDB/);
  assert.match(await readJava("ReaderActivity"), /selectionTranslatorReader\.read\(\)/);
  assert.doesNotThrow(() => new vm.Script(script));
});

test("what a page offers is text in one shape and nothing else", () => {
  const rect = { left: 1, top: 2, width: 3, height: 4 };
  const good = { kind: "selection", text: " bank ", sentence: "The bank.", start: 4, rect, title: "T" };
  assert.deepEqual(readProposal(JSON.stringify(good)), {
    ...good,
    id: 0,
    text: "bank",
    rect: { ...rect, right: 4, bottom: 6 }
  });

  for (const bad of ["", "null", "1", "[]", "{", '"text"', JSON.stringify({ ...good, kind: "save" }),
    JSON.stringify({ ...good, kind: "__proto__" }), JSON.stringify({ ...good, text: { a: 1 } }),
    JSON.stringify({ ...good, text: "  " }), JSON.stringify({ ...good, rect: null }),
    JSON.stringify({ ...good, rect: { ...rect, left: "1" } }),
    JSON.stringify({ ...good, rect: { ...rect, width: -1 } })]) {
    assert.equal(readProposal(bad).kind, "none", bad);
  }

  const odd = readProposal(JSON.stringify({
    ...good,
    text: "a".repeat(50_000),
    sentence: "b".repeat(50_000),
    title: ["x"],
    start: 1e9,
    id: "1",
    rect: { ...rect, left: 1e300 }
  }));
  // One more than the translator takes, so that people see that it is too long.
  assert.equal(odd.text.length, 10_001);
  assert.equal(odd.sentence.length, 2_000);
  assert.deepEqual([odd.title, odd.start, odd.id, odd.rect.left], ["", 0, 0, 1e5]);
});

// The sheet.

test("the sheet says what a translation without a sentence is worth", () => {
  assert.equal(getHint("bank", { canSaveWord }), HINTS.alone);
  assert.equal(getHint("He sat on the bank of the river.", { canSaveWord }), HINTS.tap);
  assert.equal(getHint("Long text. ".repeat(100), { canSaveWord }), "");
});

// chrome.* for the app's pages.

async function createApp() {
  const source = await read("android/web/chrome_api.js");
  const stored = new Map();
  const pages = new Set();
  const started = [];

  function open(pathname) {
    const listeners = {};
    const page = { listeners, channels: [] };
    const context = vm.createContext({
      location: { pathname, origin: "https://app", href: `https://app${pathname}` },
      document: { readyState: "complete" },
      navigator: { language: "ro" },
      crypto,
      setTimeout,
      clearTimeout,
      URL,
      BroadcastChannel: class {
        constructor() {
          page.channels.push(this);
        }
        addEventListener(type, listener) {
          this.listener = listener;
        }
        postMessage(message) {
          const data = structuredClone(message);
          for (const other of pages) {
            if (other !== page) {
              setTimeout(() => pages.has(other) && other.channels.forEach((channel) => channel.listener({ data })));
            }
          }
        }
      },
      localStorage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem(key, newValue) {
          const oldValue = stored.get(key) ?? null;
          stored.set(key, newValue);
          for (const other of pages) {
            if (other !== page) {
              other.listeners.storage?.({ key, oldValue, newValue });
            }
          }
        }
      },
      addEventListener: (type, listener) => {
        listeners[type] = listener;
      },
      android: { startBackground: () => started.push(pathname) }
    });
    vm.runInContext(source, context);
    pages.add(page);
    page.chrome = context.chrome;
    page.close = () => pages.delete(page);
    return page;
  }

  return { open, started };
}

test("messages reach the background page and come back", async () => {
  const app = await createApp();
  const page = app.open("/learn.html");
  // Waits for the background page, which starts later.
  const answer = page.chrome.runtime.sendMessage({ type: "ASK", value: 1 });
  await wait(20);
  assert.deepEqual(app.started, ["/learn.html"]);

  const background = app.open("/app/background.html");
  const seen = [];
  background.chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    seen.push([message.value, sender.id, sender.url]);
    setTimeout(() => sendResponse({ doubled: message.value * 2 }));
    return true;
  });
  background.listeners.load();
  assert.equal((await answer).doubled, 2);
  assert.deepEqual(seen, [[1, "app", "https://app/learn.html"]]);

  const viaCallback = await new Promise((resolve) =>
    page.chrome.runtime.sendMessage({ value: 4 }, resolve));
  assert.equal(viaCallback.doubled, 8);
});

test("a message without an answer ends, and a closed background page is an error", async () => {
  const app = await createApp();
  const page = app.open("/learn.html");
  const background = app.open("/app/background.html");
  assert.equal(await page.chrome.runtime.sendMessage({}), undefined);

  background.chrome.runtime.onMessage.addListener(() => true);
  const lost = page.chrome.runtime.sendMessage({});
  lost.catch(() => {});
  await wait(20);
  background.close();
  const next = app.open("/app/background.html");
  next.listeners.load();
  await assert.rejects(lost, /was closed/);
});

test("ports carry messages both ways until one side closes", async () => {
  const app = await createApp();
  const page = app.open("/app/home.html");
  const background = app.open("/app/background.html");
  const closed = [];
  background.chrome.runtime.onConnect.addListener((port) => {
    assert.equal(port.name, "engine");
    port.onMessage.addListener((value) => port.postMessage(value + 1));
    port.onDisconnect.addListener(() => closed.push("background"));
  });

  const port = page.chrome.runtime.connect({ name: "engine" });
  const answers = [];
  port.onMessage.addListener((value) => answers.push(value));
  port.postMessage(1);
  port.postMessage(5);
  await wait(30);
  assert.deepEqual(answers, [2, 6]);
  port.disconnect();
  await wait(20);
  assert.deepEqual(closed, ["background"]);
  assert.throws(() => port.postMessage(1), /closed/);

  const other = page.chrome.runtime.connect({ name: "engine" });
  other.onDisconnect.addListener(() => closed.push("page"));
  await wait(20);
  background.close();
  app.open("/app/background.html").listeners.load();
  await wait(20);
  assert.deepEqual(closed, ["background", "page"]);
});

test("settings are shared by all pages of the app", async () => {
  const app = await createApp();
  const first = app.open("/app/home.html").chrome.storage;
  const second = app.open("/app/background.html").chrome.storage;
  const changes = [];
  second.onChanged.addListener((change, area) => changes.push([area, change]));
  await first.sync.set({ targetLang: "ro" });
  await first.sync.set({ targetLang: "ro" });
  await first.local.set({ badge: 1 });
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(changes), [
    ["sync", { targetLang: { newValue: "ro" } }],
    ["local", { badge: { newValue: 1 } }]
  ]);
  assert.deepEqual(plain(await second.sync.get({ targetLang: "", provider: "local" })),
    { targetLang: "ro", provider: "local" });
  assert.deepEqual(plain(await second.sync.get(["provider"])), {});
  await second.sync.remove("targetLang");
  assert.deepEqual(plain(await new Promise((resolve) => first.sync.get(null, resolve))), {});
});

// The words.

test("saved words come back when Android cleared the storage", async () => {
  const createStore = () => createVocabularyStore({ indexedDB: new IDBFactory(), keyRange: IDBKeyRange });
  let file = "";
  const android = {
    readBackup: () => file,
    writeBackup: (text) => {
      file = text;
    }
  };
  const before = createStore();
  await before.save({ word: "bank", translation: "mal", lang: "ro", sentence: "On the bank.", url: "", title: "" });
  createWordsBackup(android, before, 1).schedule();
  await wait(100);

  const after = createStore();
  const backup = createWordsBackup(android, after);
  await backup.restore();
  assert.deepEqual((await after.list()).map(({ word, translation }) => [word, translation]), [["bank", "mal"]]);

  // Words that are there stay as they are.
  file = file.replaceAll("bank", "shore");
  await backup.restore();
  assert.deepEqual((await after.list()).map(({ word }) => word), ["bank"]);

  const error = console.error;
  console.error = () => {};
  try {
    file = "{broken";
    await createWordsBackup(android, createStore()).restore();
  } finally {
    console.error = error;
  }
});

test("a background page stops its engine when nobody translates", async () => {
  let stops = 0;
  const engine = {
    translate: async ({ text }) => ({ translation: text }),
    stop: () => {
      stops += 1;
    }
  };
  const chrome = { runtime: { id: "me", getURL: () => "x://", onConnect: { addListener() {} } } };
  const client = createBackgroundEngine(engine, { chrome, idleMs: 60 });
  await client.translate({ text: "a", language: "de" });
  await wait(30);
  await client.translate({ text: "b", language: "de" });
  await wait(40);
  assert.equal(stops, 0);
  await wait(60);
  assert.equal(stops, 1);
});
