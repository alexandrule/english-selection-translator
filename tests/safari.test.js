import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import test from "node:test";

import { IDBFactory } from "fake-indexeddb";

import { createDatabaseCaches } from "../extension/engine/database_cache.js";
import { createEngine } from "../extension/engine/engine.js";
import { createModelStore } from "../extension/engine/model_store.js";
import { hasNativeHost, isSafariBuild } from "../extension/platform.js";
import { createManifest } from "../tools/manifests.js";
import { fixBundleIds, getPackagerArguments, isBundleId, setVersion } from "../tools/safari-app.js";

const source = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
const manifest = createManifest(source, "safari");

test("Safari gets a background page and no permission it does not know", () => {
  assert.deepEqual(manifest.background, { scripts: ["service_worker.js"], type: "module" });
  assert.deepEqual(manifest.permissions, ["alarms", "contextMenus", "storage", "unlimitedStorage"]);
  assert.equal("key" in manifest || "minimum_chrome_version" in manifest, false);
  // Before version 26 Safari ignores 'wasm-unsafe-eval'.
  assert.deepEqual(manifest.browser_specific_settings, { safari: { strict_min_version: "26.0" } });
  assert.deepEqual(manifest.content_scripts, source.content_scripts);
  for (const file of Object.values(manifest.icons)) {
    assert.ok(existsSync(new URL(`../tools/safari/${file}`, import.meta.url)), file);
  }
});

test("each build says what it is", () => {
  const as = (browser) => ({ chrome: { runtime: { getManifest: () => createManifest(source, browser) } } });
  assert.equal(isSafariBuild(as("safari")), true);
  assert.equal(isSafariBuild(as("chrome")), false);
  assert.equal(isSafariBuild(as("firefox")), false);
  assert.equal(hasNativeHost(as("safari")), false);
  assert.equal(hasNativeHost({ chrome: { runtime: { connectNative() {} } } }), true);
});

test("a language kept in the database is still there after a restart", async () => {
  const indexedDB = new IDBFactory();
  const packed = gzipSync("model");
  const file = {
    path: "de.gz",
    download: packed.length,
    sha256: createHash("sha256").update("model").digest("hex")
  };
  const open = (fetch, models = { de: [file] }) =>
    createModelStore({ models, caches: createDatabaseCaches({ indexedDB }), fetch });
  const offline = async () => {
    throw new TypeError("offline");
  };

  const first = open(async () => new Response(packed));
  assert.equal(await first.isDownloaded("de"), false);
  await first.get("de");

  const second = open(offline);
  assert.equal(await second.isDownloaded("de"), true);
  const [data] = await second.get("de");
  assert.ok(data instanceof ArrayBuffer);
  assert.equal(Buffer.from(data).toString(), "model");

  // A newer model replaces the old one.
  const newer = open(async () => new Response(packed), { de: [{ ...file, path: "de-2.gz" }] });
  await newer.get("de");
  assert.equal(await open(offline).isDownloaded("de"), false);

  await newer.remove("de");
  assert.equal(await newer.isDownloaded("de"), false);
});

test("a language with reserved memory gets a fresh engine", async () => {
  const run = async (reserveMemory) => {
    const calls = [];
    const engine = createEngine({
      reserveMemory,
      store: { isDownloaded: async () => true, get: async () => [new ArrayBuffer(1)] },
      createWorker() {
        calls.push("start");
        let listener;
        return {
          addEventListener: (type, fn) => {
            if (type === "message") {
              listener = fn;
            }
          },
          terminate: () => calls.push("stop"),
          postMessage({ id, action, reserveMemory, texts }) {
            if (action === "load") {
              calls.push(reserveMemory);
            }
            queueMicrotask(() => listener({ data: { id, result: texts?.map(({ text }) => text) } }));
          }
        };
      }
    });
    await engine.prepare("de");
    await engine.prepare("de");
    await engine.prepare("fr");
    return calls;
  };
  assert.deepEqual(await run(true), ["start", true, "stop", "start", true]);
  assert.deepEqual(await run(false), ["start", false, false]);
});

test("the background works without menus and windows, as on an iPhone", async () => {
  const listeners = {};
  const event = (name) => ({ addListener: (listener) => (listeners[name] = listener) });
  const opened = [];
  let tabs = [];
  globalThis.indexedDB = new IDBFactory();
  globalThis.chrome = {
    runtime: {
      id: "id",
      getManifest: () => manifest,
      getURL: (path) => `safari-web-extension://id/${path}`,
      onInstalled: event("installed"),
      onMessage: event("message"),
      onConnect: event("connect")
    },
    storage: {
      onChanged: event("changed"),
      local: {},
      sync: {
        get(_, callback) {
          const settings = { provider: "local", targetLang: "ro" };
          return callback ? callback(settings) : Promise.resolve(settings);
        }
      }
    },
    alarms: { onAlarm: event("alarm"), create() {}, clear() {} },
    action: { onClicked: event("clicked"), setBadgeText() {}, setBadgeBackgroundColor() {} },
    tabs: {
      create: async ({ url }) => opened.push(url),
      update: async (id) => opened.push(id),
      query: async () => tabs,
      sendMessage: async () => false
    }
  };
  await import("../extension/service_worker.js");

  // Without a language the icon leads to the page that gets one.
  const tab = { id: 1, url: "https://example.org/" };
  await listeners.clicked(tab);
  assert.deepEqual(opened, ["safari-web-extension://id/welcome.html"]);

  const { MODELS, MODELS_URL } = await import("../extension/engine/models.js");
  const cache = await createDatabaseCaches().open("translation-models");
  for (const { path } of MODELS.ro) {
    await cache.put(`${MODELS_URL}/${path}`, new Response("x"));
  }
  await listeners.clicked(tab);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(opened.at(-1), "safari-web-extension://id/learn.html");

  tabs = [{ id: 5, windowId: 1, url: "safari-web-extension://id/learn.html" }];
  await listeners.clicked(tab);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(opened.at(-1), 5);
});

test("Apple's tool is asked for an app for iPhone, iPad and Mac", () => {
  const args = getPackagerArguments({ packager: "p", extension: "/e", project: "/x", bundleId: "a.b" });
  assert.deepEqual(args.slice(0, 4), ["p", "/e", "--project-location", "/x"]);
  assert.equal(args.some((arg) => /only/.test(arg)), false);
  assert.equal(isBundleId("com.example.Selection-Translator"), true);
  for (const wrong of ["Selection", "com.example.app; rm", "--force", "com.example.Extension", ""]) {
    assert.equal(isBundleId(wrong), false, wrong);
  }
});

test("the extension's identifier starts with the app's", () => {
  const id = "com.example.translate";
  const project = [
    "PRODUCT_BUNDLE_IDENTIFIER = \"com.example.Selection Translator\";",
    "PRODUCT_BUNDLE_IDENTIFIER = com.example.Selection-Translator;",
    "PRODUCT_BUNDLE_IDENTIFIER = com.example.translate.Extension;",
    "let extensionBundleIdentifier = \"com.example.Selection-Translator.Extension\"",
    "PRODUCT_BUNDLE_IDENTIFIER = com.other.app; MARKETING_VERSION = 1.0;"
  ].join("\n");
  const fixed = setVersion(fixBundleIds(project, id), "0.5.0");
  assert.equal(fixed, [
    "PRODUCT_BUNDLE_IDENTIFIER = \"com.example.translate\";",
    "PRODUCT_BUNDLE_IDENTIFIER = com.example.translate;",
    "PRODUCT_BUNDLE_IDENTIFIER = com.example.translate.Extension;",
    "let extensionBundleIdentifier = \"com.example.translate.Extension\"",
    "PRODUCT_BUNDLE_IDENTIFIER = com.other.app; MARKETING_VERSION = 0.5.0;"
  ].join("\n"));
  assert.equal(fixBundleIds(fixed, id), fixed);
});
