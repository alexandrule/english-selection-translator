// Persistent translation cache stored in chrome.storage.local.
// Entries are keyed by provider, model, effort, language and the selected text, and the
// least recently used entries are dropped once the cache is full.

// Bumped when the prompt changes so translations made by an older prompt
// (including refusals of short selections) are not served again.
export const CACHE_STORAGE_KEY = "translationCache.v2";
export const DEFAULT_CACHE_MAX_ENTRIES = 500;

export function createCacheKey({ provider, model = "", effort = "", targetLang = "ro", text }) {
  // Romanian was the only language at first, so its keys do not name it.
  return JSON.stringify([
    provider, model, effort, text,
    ...(targetLang === "ro" ? [] : [targetLang])
  ]);
}

export function createTranslationCache({
  storage,
  maxEntries = DEFAULT_CACHE_MAX_ENTRIES,
  now = () => Date.now()
}) {
  let entriesPromise;
  // Serialize writes so two translations finishing together don't overwrite each other.
  let writeChain = Promise.resolve();

  function load() {
    if (!entriesPromise) {
      entriesPromise = storage.get(CACHE_STORAGE_KEY)
        .then((stored) => {
          const entries = stored?.[CACHE_STORAGE_KEY];
          return entries && typeof entries === "object" && !Array.isArray(entries)
            ? entries
            : {};
        })
        .catch(() => ({}));
    }
    return entriesPromise;
  }

  function persist(entries) {
    writeChain = writeChain
      .then(() => storage.set({ [CACHE_STORAGE_KEY]: entries }))
      .catch(() => {});
    return writeChain;
  }

  return {
    async get(key) {
      const entries = await load();
      const entry = entries[key];
      if (!entry || typeof entry.translation !== "string") {
        return null;
      }
      entry.usedAt = now();
      persist(entries);
      return entry.translation;
    },

    async set(key, translation) {
      const entries = await load();
      entries[key] = { translation, usedAt: now() };

      const keys = Object.keys(entries);
      if (keys.length > maxEntries) {
        keys
          .sort((a, b) => entries[a].usedAt - entries[b].usedAt)
          .slice(0, keys.length - maxEntries)
          .forEach((oldKey) => {
            delete entries[oldKey];
          });
      }

      await persist(entries);
    },

    async clear() {
      const entries = await load();
      for (const key of Object.keys(entries)) {
        delete entries[key];
      }
      writeChain = writeChain
        .then(() => storage.remove(CACHE_STORAGE_KEY))
        .catch(() => {});
      await writeChain;
    },

    async size() {
      return Object.keys(await load()).length;
    }
  };
}
