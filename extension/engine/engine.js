// The built-in translator: loads one language at a time and translates words in
// their sentence, or whole texts piece by piece.
import { createModelStore } from "./model_store.js";
import { findPart, locateWord, lowerCapitals, markWord, quoteWord, readMarkedTranslation, readQuotedWord } from "./word_context.js";

export const MAX_LOCAL_TEXT_LENGTH = 10_000;
// Text translated at once; the popup shows each piece as it is ready.
const PIECE_LENGTH = 400;

export function createEngine({
  store = createModelStore(),
  createWorker = () => new Worker(new URL("translation_worker.js", import.meta.url)),
  // Gives each language a fresh engine with all its memory from the start.
  // Memory that grows is copied in Safari on phones: for a moment it is there
  // twice, and after it the empty parts take space too.
  reserveMemory = false
} = {}) {
  let worker = null;
  let nextId = 0;
  const waiting = new Map();
  let loadedLanguage = null;
  // Requests run one after another, because switching languages replaces the model.
  let queue = Promise.resolve();

  function call(action, message, transfer = []) {
    worker ||= startWorker();
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, action, ...message }, transfer);
    });
  }

  function startWorker() {
    const next = createWorker();
    next.addEventListener("message", ({ data: { id, result, error } }) => {
      const request = waiting.get(id);
      waiting.delete(id);
      if (error) {
        request?.reject(new Error(error));
      } else {
        request?.resolve(result);
      }
    });
    next.addEventListener("error", (event) => fail(event.message));
    return next;
  }

  // A crashed engine starts afresh with the next request.
  function fail(message) {
    worker?.terminate();
    worker = null;
    loadedLanguage = null;
    for (const { reject } of waiting.values()) {
      reject(new Error(message || "The translator stopped."));
    }
    waiting.clear();
  }

  function enqueue(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  async function load(language, onProgress) {
    if (loadedLanguage === language) {
      return;
    }
    const files = await store.get(language, onProgress);
    if (reserveMemory && loadedLanguage) {
      fail();
    }
    loadedLanguage = null;
    try {
      await call("load", { files, reserveMemory }, files);
    } catch (error) {
      fail();
      throw error;
    }
    loadedLanguage = language;
    // The first translation sets up memory and is several times slower.
    await translateTexts([{ text: "Hello." }], language);
  }

  async function translateTexts(texts, language) {
    let results;
    try {
      results = await call("translate", { texts });
    } catch (error) {
      fail();
      throw error;
    }
    return results.map((text) => tidy(text, language));
  }

  async function translateWord({ text, sentence, position, language }) {
    const [marked] = await translateTexts([
      { text: markWord(sentence, text, position), html: true }
    ], language);
    const { text: translated, parts, word } = readMarkedTranslation(marked);
    if (word) {
      return { translation: word, sentence: { text: translated, parts } };
    }
    // The tag got lost, as always in languages without spaces. Other ways to
    // translate the word can miss its meaning, so they only count when the
    // translated sentence uses the same word.
    const [quoted, alone] = await translateTexts([
      { text: quoteWord(sentence, text, position) },
      { text }
    ], language);
    for (const candidate of [readQuotedWord(quoted), alone]) {
      const part = findPart(translated, candidate);
      if (part) {
        return {
          translation: translated.slice(part.start, part.end),
          sentence: { text: translated, parts: [part] }
        };
      }
    }
    return { translation: translated };
  }

  return {
    isDownloaded: (language) => store.isDownloaded(language),

    // Loads the language if it is already on this computer.
    prepare: (language) => enqueue(async () => {
      if (await store.isDownloaded(language)) {
        await load(language);
      }
    }),

    download: (language, onProgress) => enqueue(() => load(language, onProgress)),

    translate: ({ text, sentence = "", start = 0, language }, { onProgress, onPartial, signal } = {}) =>
      enqueue(async () => {
        if (signal?.aborted) {
          return null;
        }
        await load(language, onProgress);

        const position = locateWord(sentence, text, start);
        if (position >= 0) {
          const calm = lowerCapitals(sentence);
          return translateWord({
            text: calm.slice(position, position + text.length),
            sentence: calm,
            position,
            language
          });
        }

        let translation = "";
        const pieces = splitText(lowerCapitals(text));
        for (const [index, piece] of pieces.entries()) {
          if (signal?.aborted) {
            return null;
          }
          const [translated] = await translateTexts([{ text: piece }], language);
          const separator = translation && !/^(zh|ja|th)\b/.test(language) ? " " : "";
          translation += separator + translated.trim();
          if (index < pieces.length - 1) {
            onPartial?.(translation);
          }
        }
        return { translation };
      }),

    stop: () => fail("The translator was stopped.")
  };
}

// Whole sentences, joined up to PIECE_LENGTH.
export function splitText(text) {
  const pieces = [];
  for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)) {
    const last = pieces.length - 1;
    if (last >= 0 && pieces[last].length + segment.length <= PIECE_LENGTH) {
      pieces[last] += segment;
    } else {
      pieces.push(segment);
    }
  }
  return pieces.map((piece) => piece.trim()).filter(Boolean);
}

function tidy(text, language) {
  // The Romanian model mixes the old letters with a cedilla and the correct
  // ones with a comma.
  if (language === "ro") {
    return text.replace(/[şţŞŢ]/g, (letter) => ({ ş: "ș", ţ: "ț", Ş: "Ș", Ţ: "Ț" })[letter]);
  }
  if (language === "th") {
    // Two characters that look like one and break searching.
    return text.replace(/\u0E4D\u0E32/g, "\u0E33");
  }
  return /^(ja|zh)\b/.test(language) ? text.replace(/([。！？])\s+/g, "$1") : text;
}
