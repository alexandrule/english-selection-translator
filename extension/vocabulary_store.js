// Words saved for learning, kept in IndexedDB. Unlike the translation cache,
// nothing here is dropped automatically. Used by the service worker and by
// extension pages, which share the same database.

// Classic script shared with the page; attaches its helpers to globalThis.
import "./content_logic.js";

const { canSaveWord, cleanWord, normalizeSelectedText } =
  globalThis.SelectionTranslatorContentLogic;

export const DATABASE_NAME = "vocabulary";
export const EXPORT_FORMAT = "ro-translator-vocabulary";
export const EXPORT_VERSION = 1;
export const MAX_CONTEXTS = 10;

const DATABASE_VERSION = 1;
const WORDS = "words";
const MAX_FIELD_LENGTH = 2_000;

export class VocabularyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VocabularyError";
    this.code = code;
  }
}

// "Former," and "former" are the same word.
export function normalizeWord(value) {
  return cleanWord(value).normalize("NFKC").replace(/[‘’]/g, "'").toLowerCase();
}

export function createVocabularyStore({
  indexedDB = globalThis.indexedDB,
  now = () => Date.now(),
  idFactory = () => globalThis.crypto.randomUUID()
} = {}) {
  let databasePromise = null;

  function open() {
    databasePromise ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const words = request.result.createObjectStore(WORDS, { keyPath: "id" });
        words.createIndex("normalized", "normalized", { unique: true });
        words.createIndex("createdAt", "createdAt");
      };
      request.onsuccess = () => {
        const database = request.result;
        // Let a newer version of the extension upgrade the database.
        database.onversionchange = () => {
          database.close();
          databasePromise = null;
        };
        database.onclose = () => {
          databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
    return databasePromise;
  }

  // Resolves once the data is committed, not just when the requests succeed.
  async function transact(mode, work) {
    const database = await open();
    const transaction = database.transaction(WORDS, mode);
    const committed = new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const [result] = await Promise.all([work(transaction.objectStore(WORDS)), committed]);
    return result;
  }

  // Adds the word, or adds its new sentences to the word already saved.
  async function upsert(words, entry) {
    const existing = await done(words.index("normalized").get(entry.normalized));
    if (!existing) {
      const word = { id: idFactory(), ...entry, updatedAt: now() };
      await done(words.add(word));
      return { status: "added", word };
    }

    const contexts = mergeContexts(existing.contexts, entry.contexts);
    if (contexts.length === existing.contexts.length &&
      contexts.every((context, index) => context === existing.contexts[index])) {
      return { status: "unchanged", word: existing };
    }
    const word = { ...existing, contexts, updatedAt: now() };
    await done(words.put(word));
    return { status: "updated", word };
  }

  return {
    async save({ word, translation, sentence, url, title } = {}) {
      const savedAt = now();
      const entry = createEntry({
        word,
        translation,
        contexts: [{ sentence, url, title, translation, savedAt }],
        createdAt: savedAt
      }, savedAt);
      if (!entry) {
        throw new VocabularyError("INVALID_WORD", "Only words and short phrases can be saved.");
      }
      return transact("readwrite", (words) => upsert(words, entry));
    },

    list() {
      return transact("readonly", (words) => done(words.index("createdAt").getAll()));
    },

    count() {
      return transact("readonly", (words) => done(words.count()));
    },

    async exportData() {
      return {
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        exportedAt: new Date(now()).toISOString(),
        words: (await this.list()).map(({ word, translation, contexts, createdAt }) => ({
          word,
          translation,
          contexts,
          createdAt
        }))
      };
    },

    // Merges an exported file into the saved words; never deletes anything.
    async importData(data) {
      if (data?.format !== EXPORT_FORMAT || !Array.isArray(data.words)) {
        throw new VocabularyError("INVALID_FILE", "This is not a saved words file.");
      }
      if (data.version !== EXPORT_VERSION) {
        throw new VocabularyError("UNSUPPORTED_VERSION", "This file needs a different extension version.");
      }

      const importedAt = now();
      const entries = data.words.map((item) => createEntry(item, importedAt));
      const summary = { added: 0, updated: 0, unchanged: 0, skipped: 0 };
      await transact("readwrite", async (words) => {
        for (const entry of entries) {
          const status = entry ? (await upsert(words, entry)).status : "skipped";
          summary[status] += 1;
        }
      });
      return summary;
    }
  };
}

function createEntry(item, fallbackTime) {
  const translation = cleanField(item?.translation);
  if (!canSaveWord(item?.word) || !translation) {
    return null;
  }
  const contexts = (Array.isArray(item.contexts) ? item.contexts : []).map((context) => ({
    sentence: cleanField(context?.sentence),
    url: cleanUrl(context?.url),
    title: cleanField(context?.title),
    translation: cleanField(context?.translation) || translation,
    savedAt: cleanTime(context?.savedAt, fallbackTime)
  }));
  return {
    word: cleanWord(item.word),
    normalized: normalizeWord(item.word),
    translation,
    contexts: mergeContexts([], contexts),
    createdAt: cleanTime(item.createdAt, fallbackTime)
  };
}

// Keeps the newest contexts, oldest first, one per sentence.
function mergeContexts(current, added) {
  const merged = [...current];
  for (const context of added) {
    const isKnown = merged.some((other) => context.sentence
      ? other.sentence === context.sentence
      : other.url === context.url);
    if (!isKnown) {
      merged.push(context);
    }
  }
  return merged.sort((a, b) => a.savedAt - b.savedAt).slice(-MAX_CONTEXTS);
}

function cleanField(value) {
  return typeof value === "string"
    ? normalizeSelectedText(value).slice(0, MAX_FIELD_LENGTH)
    : "";
}

function cleanUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value) && value.length <= MAX_FIELD_LENGTH
    ? value
    : "";
}

function cleanTime(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
