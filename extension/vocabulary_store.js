// Words saved for learning, kept in IndexedDB. Unlike the translation cache,
// nothing here is dropped automatically. Used by the service worker and by
// extension pages, which share the same database.

// Classic script shared with the page; attaches its helpers to globalThis.
import "./content_logic.js";
import { cleanCard, isRating, scheduleReview } from "./scheduler.js";

const { canSaveWord, cleanWord, normalizeSelectedText } =
  globalThis.SelectionTranslatorContentLogic;

export const DATABASE_NAME = "vocabulary";
export const EXPORT_FORMAT = "ro-translator-vocabulary";
// Version 1 files have no review progress, version 2 files no language. Both
// can still be imported.
export const EXPORT_VERSION = 3;
// The only language before version 3.
const FIRST_LANGUAGE = "ro";
export const MAX_CONTEXTS = 10;

const DATABASE_VERSION = 4;
const WORDS = "words";
const REVIEWS = "reviews";
const MAX_FIELD_LENGTH = 2_000;
const MAX_FORMS = 12;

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
  keyRange = globalThis.IDBKeyRange,
  now = () => Date.now(),
  idFactory = () => globalThis.crypto.randomUUID()
} = {}) {
  let databasePromise = null;

  function open() {
    databasePromise ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = ({ oldVersion }) => {
        upgrade(request.result, request.transaction, oldVersion);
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
    const transaction = database.transaction([WORDS, REVIEWS], mode);
    const committed = new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const working = work(
      transaction.objectStore(WORDS),
      transaction.objectStore(REVIEWS)
    ).catch((error) => {
      // Never commit half of a change.
      try {
        transaction.abort();
      } catch {
        // Already finished.
      }
      throw error;
    });
    const [result] = await Promise.all([working, committed]);
    return result;
  }

  // Adds the word, or adds its new sentences to the word already saved.
  // `wordId` adds them to that word even though the text is another form of it.
  async function upsert(words, entry, wordId) {
    const existing = wordId
      ? await getWord(words, wordId)
      : await done(words.index("langWord").get([entry.lang, entry.normalized]));
    if (!existing) {
      const word = withForms({
        id: idFactory(),
        ...entry,
        dueAt: entry.card?.due ?? entry.createdAt,
        updatedAt: now()
      });
      await done(words.add(word));
      return { status: "added", word };
    }

    const contexts = mergeContexts(existing.contexts, entry.contexts);
    // An imported word brings its progress when it was reviewed more recently.
    const card = (entry.card?.last_review ?? 0) > (existing.card?.last_review ?? 0)
      ? entry.card
      : existing.card;
    if (card === existing.card && contexts.length === existing.contexts.length &&
      contexts.every((context, index) => context === existing.contexts[index])) {
      return { status: "unchanged", word: existing };
    }
    const word = withForms({
      ...existing,
      contexts,
      card,
      dueAt: card?.due ?? existing.dueAt,
      updatedAt: now()
    });
    await done(words.put(word));
    return { status: "updated", word };
  }

  return {
    async save({
      word, translation, sentence, sentenceTranslation, url, title, wordId, lang
    } = {}) {
      const savedAt = now();
      const entry = createEntry({
        word,
        translation,
        lang,
        contexts: [{
          text: word, sentence, sentenceTranslation, url, title, translation, savedAt
        }],
        createdAt: savedAt
      }, savedAt);
      if (!entry) {
        throw new VocabularyError("INVALID_WORD", "Only words and short phrases can be saved.");
      }
      const result = await transact("readwrite", (words) => upsert(words, entry, wordId));
      return { ...result, context: entry.contexts[0] };
    },

    get(id) {
      return transact("readonly", (words) => getWord(words, id));
    },

    // The saved word, and whether this sentence is already one of its examples.
    // `exact` is false when another form of the word is saved ("gain" for "gains").
    async find({ word, sentence, lang = FIRST_LANGUAGE } = {}) {
      if (!canSaveWord(word)) {
        return null;
      }
      const normalized = normalizeWord(word);
      const saved = await transact("readonly", async (words) =>
        await done(words.index("langWord").get([lang, normalized])) ||
        (await done(words.index("forms").getAll(normalized))).find((other) => other.lang === lang)
      );
      const text = cleanField(sentence);
      return saved
        ? {
          word: saved,
          exact: saved.normalized === normalized,
          hasSentence: saved.contexts.some((context) => context.sentence === text)
        }
        : null;
    },

    // Stores what the provider said about the word in one of its sentences.
    // Leaves updatedAt alone, so a card being reviewed is not reset.
    setDetails(id, context, details) {
      return transact("readwrite", async (words) => {
        const existing = await getWord(words, id);
        const word = withForms({
          ...existing,
          contexts: existing.contexts.map((other) => isSameContext(other, context)
            ? { ...other, details: cleanDetails(details) }
            : other)
        });
        await done(words.put(word));
        return word;
      });
    },

    // Records how well the word was known and plans when it comes back.
    async review(id, rating) {
      if (!isRating(rating)) {
        throw new VocabularyError("INVALID_RATING", "Unknown rating.");
      }
      return transact("readwrite", async (words, reviews) => {
        const existing = await getWord(words, id);
        const reviewedAt = now();
        const card = scheduleReview(existing.card, rating, reviewedAt);
        const word = { ...existing, card, dueAt: card.due, updatedAt: reviewedAt };
        await done(words.put(word));
        await done(reviews.add({ wordId: id, rating, reviewedAt }));
        return word;
      });
    },

    async update(id, { word, translation } = {}) {
      const newTranslation = cleanField(translation);
      if (!canSaveWord(word) || !newTranslation) {
        throw new VocabularyError("INVALID_WORD", "Enter a word or short phrase and its translation.");
      }
      const normalized = normalizeWord(word);
      return transact("readwrite", async (words) => {
        const existing = await getWord(words, id);
        const sameWord = await done(words.index("langWord").get([existing.lang, normalized]));
        if (sameWord && sameWord.id !== id) {
          throw new VocabularyError("DUPLICATE_WORD", `"${sameWord.word}" is already saved.`);
        }
        const updated = withForms({
          ...existing,
          word: cleanWord(word),
          normalized,
          translation: newTranslation,
          // A corrected translation must not stay behind as an alternative.
          contexts: existing.contexts.map((context) =>
            context.translation === existing.translation
              ? { ...context, translation: newTranslation }
              : context
          ),
          updatedAt: now()
        });
        await done(words.put(updated));
        return updated;
      });
    },

    remove(id) {
      return transact("readwrite", async (words, reviews) => {
        await done(words.delete(id));
        for (const key of await done(reviews.index("wordId").getAllKeys(id))) {
          await done(reviews.delete(key));
        }
      });
    },

    listByDue({ lang = FIRST_LANGUAGE } = {}) {
      return transact("readonly", (words) =>
        // An array sorts after every number: all due dates of the language.
        done(words.index("langDue").getAll(keyRange.bound([lang], [lang, []]))));
    },

    // How many words are due, and when the next one will be (null if none).
    async getDueSummary({ lang = FIRST_LANGUAGE } = {}) {
      const time = now();
      return transact("readonly", async (words) => {
        const index = words.index("langDue");
        const due = await done(index.count(keyRange.bound([lang], [lang, time])));
        const next = await done(index.get(keyRange.bound([lang, time], [lang, []], true)));
        return { due, nextDueAt: next?.dueAt ?? null };
      });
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
        words: await transact("readonly", async (words, reviews) => {
          const history = new Map();
          for (const { wordId, rating, reviewedAt } of await done(reviews.getAll())) {
            history.set(wordId, [...(history.get(wordId) || []), { rating, reviewedAt }]);
          }
          return (await done(words.index("createdAt").getAll())).map((word) => ({
            word: word.word,
            translation: word.translation,
            lang: word.lang,
            contexts: word.contexts,
            createdAt: word.createdAt,
            card: word.card,
            reviews: history.get(word.id) || []
          }));
        })
      };
    },

    // Merges an exported file into the saved words; never deletes anything.
    async importData(data) {
      if (data?.format !== EXPORT_FORMAT || !Array.isArray(data.words)) {
        throw new VocabularyError("INVALID_FILE", "This is not a saved words file.");
      }
      if (![1, 2, EXPORT_VERSION].includes(data.version)) {
        throw new VocabularyError("UNSUPPORTED_VERSION", "This file needs a different extension version.");
      }

      const importedAt = now();
      const entries = data.words.map((item) => ({
        entry: createEntry(item, importedAt),
        history: cleanReviews(item?.reviews)
      }));
      const summary = { added: 0, updated: 0, unchanged: 0, skipped: 0 };
      await transact("readwrite", async (words, reviews) => {
        for (const { entry, history } of entries) {
          if (!entry) {
            summary.skipped += 1;
            continue;
          }
          const { status, word } = await upsert(words, entry);
          summary[status] += 1;
          await addReviews(reviews, word.id, history);
        }
      });
      return summary;
    }
  };
}

function upgrade(database, transaction, oldVersion) {
  if (oldVersion < 1) {
    const words = database.createObjectStore(WORDS, { keyPath: "id" });
    words.createIndex("normalized", "normalized", { unique: true });
    words.createIndex("createdAt", "createdAt");
  }
  if (oldVersion < 2) {
    const reviews = database.createObjectStore(REVIEWS, { autoIncrement: true });
    reviews.createIndex("wordId", "wordId");
    transaction.objectStore(WORDS).createIndex("dueAt", "dueAt");
  }
  if (oldVersion < 3) {
    transaction.objectStore(WORDS).createIndex("forms", "forms", { multiEntry: true });
  }
  if (oldVersion < 4) {
    const words = transaction.objectStore(WORDS);
    // The same word can be saved once per language.
    words.deleteIndex("normalized");
    words.createIndex("langWord", ["lang", "normalized"], { unique: true });
    words.createIndex("langDue", ["lang", "dueAt"]);
    // One pass for every older version, so two passes never overwrite each other.
    words.openCursor().onsuccess = ({ target: { result: cursor } }) => {
      if (cursor) {
        cursor.update(withForms({
          // Words saved before reviews existed are new and due right away.
          card: null,
          dueAt: cursor.value.createdAt,
          lang: FIRST_LANGUAGE,
          ...cursor.value
        }));
        cursor.continue();
      }
    };
  }
}

// Every known form of the word, so "gains" finds a saved "gain".
function withForms(word) {
  const forms = word.contexts.flatMap((context) => context.details
    ? [normalizeWord(context.details.baseForm), ...context.details.forms.map(normalizeWord)]
    : []);
  return { ...word, forms: [...new Set([word.normalized, ...forms])].filter(Boolean) };
}

async function getWord(words, id) {
  const word = await done(words.get(id));
  if (!word) {
    throw new VocabularyError("WORD_NOT_FOUND", "This word is no longer saved.");
  }
  return word;
}

async function addReviews(reviews, wordId, history) {
  if (!history.length) {
    return;
  }
  const known = new Set(
    (await done(reviews.index("wordId").getAll(wordId))).map((review) => review.reviewedAt)
  );
  for (const review of history) {
    if (!known.has(review.reviewedAt)) {
      known.add(review.reviewedAt);
      await done(reviews.add({ wordId, ...review }));
    }
  }
}

function cleanReviews(value) {
  return (Array.isArray(value) ? value : [])
    .filter((review) => isRating(review?.rating) && cleanTime(review.reviewedAt, 0))
    .map(({ rating, reviewedAt }) => ({ rating, reviewedAt }));
}

function createEntry(item, fallbackTime) {
  const translation = cleanField(item?.translation);
  if (!canSaveWord(item?.word) || !translation) {
    return null;
  }
  const contexts = (Array.isArray(item.contexts) ? item.contexts : []).map((context) => ({
    // The form used in the sentence.
    text: canSaveWord(context?.text) ? cleanWord(context.text) : cleanWord(item.word),
    sentence: cleanField(context?.sentence),
    sentenceTranslation: cleanField(context?.sentenceTranslation),
    url: cleanUrl(context?.url),
    title: cleanField(context?.title),
    translation: cleanField(context?.translation) || translation,
    savedAt: cleanTime(context?.savedAt, fallbackTime),
    details: cleanDetails(context?.details)
  }));
  return {
    word: cleanWord(item.word),
    normalized: normalizeWord(item.word),
    lang: cleanLanguage(item.lang),
    translation,
    contexts: mergeContexts([], contexts),
    card: cleanCard(item.card),
    createdAt: cleanTime(item.createdAt, fallbackTime)
  };
}

// Keeps the newest contexts, oldest first, one per sentence.
function mergeContexts(current, added) {
  const merged = [...current];
  for (const context of added) {
    const index = merged.findIndex((other) => isSameContext(other, context));
    if (index < 0) {
      merged.push(context);
    } else if (context.details && !merged[index].details) {
      merged[index] = { ...merged[index], details: context.details };
    }
  }
  return merged.sort((a, b) => a.savedAt - b.savedAt).slice(-MAX_CONTEXTS);
}

function isSameContext(a, b) {
  return b.sentence ? a.sentence === b.sentence : a.url === b.url;
}

function cleanDetails(value) {
  const details = {
    baseForm: cleanField(value?.baseForm),
    forms: (Array.isArray(value?.forms) ? value.forms : [])
      .filter(canSaveWord)
      .slice(0, MAX_FORMS)
      .map(cleanWord),
    partOfSpeech: cleanField(value?.partOfSpeech),
    meaning: cleanField(value?.meaning),
    example: cleanField(value?.example),
    exampleTranslation: cleanField(value?.exampleTranslation)
  };
  return details.baseForm && details.meaning ? details : null;
}

function cleanField(value) {
  return typeof value === "string"
    ? normalizeSelectedText(value).slice(0, MAX_FIELD_LENGTH)
    : "";
}

function cleanLanguage(value) {
  return typeof value === "string" && /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/.test(value)
    ? value
    : FIRST_LANGUAGE;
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
