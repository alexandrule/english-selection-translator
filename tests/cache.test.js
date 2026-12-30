import assert from "node:assert/strict";
import test from "node:test";

import {
  CACHE_STORAGE_KEY,
  createCacheKey,
  createTranslationCache
} from "../extension/translation_cache.js";
import { translateSelectionWithNativeHost } from "../extension/service_logic.js";
import { DEFAULT_SETTINGS, getProviderOptions } from "../extension/settings.js";

function createMemoryStorage(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    async get(key) {
      return Object.hasOwn(data, key) ? { [key]: structuredClone(data[key]) } : {};
    },
    async set(items) {
      Object.assign(data, structuredClone(items));
    },
    async remove(key) {
      delete data[key];
    }
  };
}

test("cache stores and returns translations and persists them", async () => {
  const storage = createMemoryStorage();
  const cache = createTranslationCache({ storage });
  const key = createCacheKey({ provider: "claude", model: "haiku", effort: "low", text: "Hello" });

  assert.equal(await cache.get(key), null);
  await cache.set(key, "Salut");
  assert.equal(await cache.get(key), "Salut");

  const reloaded = createTranslationCache({ storage });
  assert.equal(await reloaded.get(key), "Salut");
});

test("cache keys differ by provider, model and effort", () => {
  const base = { provider: "claude", model: "haiku", effort: "low", text: "Hello" };
  const keys = new Set([
    createCacheKey(base),
    createCacheKey({ ...base, provider: "codex" }),
    createCacheKey({ ...base, model: "sonnet" }),
    createCacheKey({ ...base, effort: "high" })
  ]);
  assert.equal(keys.size, 4);
});

test("cache drops the least recently used entries when full", async () => {
  let clock = 0;
  const cache = createTranslationCache({
    storage: createMemoryStorage(),
    maxEntries: 2,
    now: () => ++clock
  });

  await cache.set("a", "A");
  await cache.set("b", "B");
  await cache.get("a");
  await cache.set("c", "C");

  assert.equal(await cache.get("a"), "A");
  assert.equal(await cache.get("b"), null);
  assert.equal(await cache.get("c"), "C");
  assert.equal(await cache.size(), 2);
});

test("cache clear removes everything from storage", async () => {
  const storage = createMemoryStorage();
  const cache = createTranslationCache({ storage });
  await cache.set("a", "A");

  await cache.clear();

  assert.equal(await cache.get("a"), null);
  assert.equal(Object.hasOwn(storage.data, CACHE_STORAGE_KEY), false);
});

test("cache ignores corrupt stored data", async () => {
  const cache = createTranslationCache({
    storage: createMemoryStorage({ [CACHE_STORAGE_KEY]: ["not", "an", "object"] })
  });
  assert.equal(await cache.get("a"), null);
});

test("cached translations skip the native host", async () => {
  const cache = createTranslationCache({ storage: createMemoryStorage() });
  let nativeCalls = 0;
  const options = {
    provider: "claude",
    model: "haiku",
    effort: "low",
    cache,
    sendNativeMessage: async (_hostName, payload) => {
      nativeCalls += 1;
      assert.equal(payload.model, "haiku");
      assert.equal(payload.effort, "low");
      return { id: payload.id, ok: true, translation: "Salut" };
    }
  };
  const message = { type: "TRANSLATE_SELECTION", text: "  Hello  " };

  const first = await translateSelectionWithNativeHost(message, options);
  const second = await translateSelectionWithNativeHost(message, options);

  assert.deepEqual(first, { ok: true, translation: "Salut" });
  assert.deepEqual(second, { ok: true, translation: "Salut", cached: true });
  assert.equal(nativeCalls, 1);
});

test("failed translations are not cached", async () => {
  const cache = createTranslationCache({ storage: createMemoryStorage() });
  let nativeCalls = 0;
  const options = {
    provider: "codex",
    cache,
    sendNativeMessage: async (_hostName, payload) => {
      nativeCalls += 1;
      return { id: payload.id, ok: false, errorCode: "PROVIDER_EXIT" };
    }
  };
  const message = { type: "TRANSLATE_SELECTION", text: "Hello" };

  await translateSelectionWithNativeHost(message, options);
  await translateSelectionWithNativeHost(message, options);

  assert.equal(nativeCalls, 2);
  assert.equal(await cache.size(), 0);
});

test("a broken cache never blocks a translation", async () => {
  const brokenCache = {
    async get() {
      throw new Error("storage unavailable");
    },
    async set() {
      throw new Error("quota exceeded");
    }
  };

  const result = await translateSelectionWithNativeHost(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "codex",
      cache: brokenCache,
      sendNativeMessage: async (_hostName, payload) => ({
        id: payload.id,
        ok: true,
        translation: "Salut"
      })
    }
  );

  assert.deepEqual(result, { ok: true, translation: "Salut" });
});

test("settings default to the fast models", () => {
  assert.deepEqual(getProviderOptions({ provider: "claude" }), {
    provider: "claude",
    targetLang: "ro",
    model: "haiku",
    effort: "low"
  });
  assert.deepEqual(getProviderOptions({ provider: "codex", targetLang: "de" }), {
    provider: "codex",
    targetLang: "de",
    model: "",
    effort: "low"
  });
});

test("the built-in translator is the default", () => {
  assert.deepEqual(getProviderOptions({}), {
    provider: "local",
    targetLang: "ro",
    model: "",
    effort: ""
  });
});

test("cached translations are kept apart by language", () => {
  const base = { provider: "codex", text: "Hello" };
  assert.notEqual(createCacheKey(base), createCacheKey({ ...base, targetLang: "de" }));
  // Translations cached before other languages existed are still found.
  assert.equal(createCacheKey({ ...base, targetLang: "ro" }), '["codex","","","Hello"]');
});

test("settings allow clearing model and effort back to CLI defaults", () => {
  assert.deepEqual(
    getProviderOptions({ provider: "claude", claudeModel: "", claudeEffort: "" }),
    { provider: "claude", targetLang: "ro", model: "", effort: "" }
  );
});
