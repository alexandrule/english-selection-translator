import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import {
  MAX_CONTEXTS,
  createVocabularyStore,
  normalizeWord
} from "../extension/vocabulary_store.js";

const { canSaveWord, pickSentence } = globalThis.SelectionTranslatorContentLogic;

function createStore(indexedDB = new IDBFactory()) {
  let clock = 1_000;
  return createVocabularyStore({ indexedDB, keyRange: IDBKeyRange, now: () => ++clock });
}

const former = {
  word: "Former,",
  translation: "fost",
  sentence: "The Former, not the latter.",
  url: "https://example.com/a",
  title: "Example"
};

test("saves a word with its sentence and keeps it after reopening", async () => {
  const indexedDB = new IDBFactory();
  const { status } = await createStore(indexedDB).save(former);
  assert.equal(status, "added");

  const [word] = await createStore(indexedDB).list();
  assert.equal(word.word, "Former");
  assert.equal(word.normalized, "former");
  assert.equal(word.translation, "fost");
  assert.equal(word.contexts[0].sentence, former.sentence);
  assert.equal(word.contexts[0].url, former.url);
});

test("saving a word again adds the new sentence, not a duplicate", async () => {
  const store = createStore();
  await store.save(former);
  assert.equal((await store.save(former)).status, "unchanged");
  const again = await store.save({
    ...former,
    word: "former",
    translation: "anterior",
    sentence: "A former teacher."
  });

  assert.equal(again.status, "updated");
  assert.equal(await store.count(), 1);
  assert.equal(again.word.translation, "fost");
  assert.deepEqual(again.word.contexts.map((context) => context.translation), ["fost", "anterior"]);
});

test("two saves of one word at the same time keep one entry", async () => {
  const store = createStore();
  const results = await Promise.all([
    store.save(former),
    store.save({ ...former, sentence: "A former teacher." })
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["added", "updated"]);
  assert.equal(await store.count(), 1);
});

test("keeps only the newest sentences", async () => {
  const store = createStore();
  for (let index = 0; index <= MAX_CONTEXTS; index += 1) {
    await store.save({ ...former, sentence: `Former ${index}.` });
  }
  const [word] = await store.list();
  assert.equal(word.contexts.length, MAX_CONTEXTS);
  assert.equal(word.contexts[0].sentence, "Former 1.");
});

test("rejects long text, empty translations and unsafe URLs", async () => {
  const store = createStore();
  await assert.rejects(store.save({ ...former, word: "one two three four five six" }), {
    code: "INVALID_WORD"
  });
  await assert.rejects(store.save({ ...former, translation: " " }), { code: "INVALID_WORD" });
  const { word } = await store.save({ ...former, url: "javascript:alert(1)" });
  assert.equal(word.contexts[0].url, "");
});

test("export and import restore words and merge with existing ones", async () => {
  const source = createStore();
  await source.save(former);
  await source.save({ word: "gain", translation: "câștig" });
  const data = JSON.parse(JSON.stringify(await source.exportData()));

  const target = createStore();
  await target.save({ ...former, sentence: "A former teacher." });
  data.words.push({ word: "broken" }, null);
  assert.deepEqual(await target.importData(data), {
    added: 1,
    updated: 1,
    unchanged: 0,
    skipped: 2
  });
  assert.deepEqual(await target.importData(data), {
    added: 0,
    updated: 0,
    unchanged: 2,
    skipped: 2
  });
  assert.equal(await target.count(), 2);
});

test("import rejects other files", async () => {
  const store = createStore();
  await assert.rejects(store.importData(null), { code: "INVALID_FILE" });
  await assert.rejects(
    store.importData({ format: "ro-translator-vocabulary", version: 99, words: [] }),
    { code: "UNSUPPORTED_VERSION" }
  );
});

test("recognizes words and short phrases", () => {
  assert.equal(normalizeWord(" “Don’t” "), "don't");
  assert.equal(canSaveWord("take it for granted"), true);
  assert.equal(canSaveWord("123"), false);
  assert.equal(canSaveWord(undefined), false);
});

test("picks the sentence around the selection", () => {
  assert.equal(
    pickSentence("It rained. The ", "former ", "teacher left. He was sad."),
    "The former teacher left."
  );
});

test("upgrades words saved before reviews existed", async () => {
  const indexedDB = new IDBFactory();
  await new Promise((resolve, reject) => {
    const request = indexedDB.open("vocabulary", 1);
    request.onupgradeneeded = () => {
      const words = request.result.createObjectStore("words", { keyPath: "id" });
      words.createIndex("normalized", "normalized", { unique: true });
      words.createIndex("createdAt", "createdAt");
      words.add({
        id: "old",
        word: "former",
        normalized: "former",
        translation: "fost",
        contexts: [],
        createdAt: 5,
        updatedAt: 5
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });

  const store = createStore(indexedDB);
  const [word] = await store.listByDue();
  assert.equal(word.translation, "fost");
  assert.equal(word.dueAt, 5);
  assert.deepEqual(await store.getDueSummary(), { due: 1, nextDueAt: null });
});

test("a review moves the due date and saving again keeps the progress", async () => {
  const store = createStore();
  const { word } = await store.save(former);
  const reviewed = await store.review(word.id, "easy");
  assert.ok(reviewed.dueAt > Date.parse("1970-01-02"));
  assert.deepEqual(await store.getDueSummary(), { due: 0, nextDueAt: reviewed.dueAt });

  const again = await store.save({ ...former, sentence: "A former teacher." });
  assert.equal(again.word.dueAt, reviewed.dueAt);
  assert.deepEqual(again.word.card, reviewed.card);
  await assert.rejects(store.review(word.id, "perfect"), { code: "INVALID_RATING" });
  await assert.rejects(store.review("missing", "good"), { code: "WORD_NOT_FOUND" });
});

test("finds a saved word and knows its sentences", async () => {
  const store = createStore();
  assert.equal(await store.find(former), null);
  await store.save(former);
  assert.equal((await store.find({ ...former, word: "FORMER" })).hasSentence, true);
  assert.equal((await store.find({ word: "former", sentence: "New one." })).hasSentence, false);
  assert.equal(await store.find({ word: "one two three four five six" }), null);
});

const gainDetails = {
  baseForm: "gain",
  forms: ["gain", "gains", "gained", "gaining"],
  partOfSpeech: "noun",
  meaning: "câștig",
  example: "It was a small gain.",
  exampleTranslation: "A fost un câștig mic."
};

test("details let other forms find the saved word", async () => {
  const store = createStore();
  const { word, context } = await store.save({
    word: "gain",
    translation: "câștig",
    sentence: "A gain."
  });
  assert.equal(await store.find({ word: "gained" }), null);
  const detailed = await store.setDetails(word.id, context, gainDetails);
  assert.equal(detailed.updatedAt, word.updatedAt);

  const found = await store.find({ word: "Gained" });
  assert.equal(found.exact, false);
  assert.equal(found.word.word, "gain");
  assert.equal((await store.find({ word: "gain" })).exact, true);

  const gained = { word: "gained", translation: "a câștigat", sentence: "She gained time." };
  const merged = await store.save({ ...gained, wordId: word.id });
  assert.equal(merged.status, "updated");
  assert.equal(merged.word.word, "gain");
  assert.equal(merged.word.contexts[1].text, "gained");

  assert.equal((await store.save(gained)).status, "added");
  assert.equal((await store.find({ word: "gained" })).exact, true);
});

test("import brings details to a sentence that has none", async () => {
  const source = createStore();
  const saved = await source.save(former);
  await source.setDetails(saved.word.id, saved.context, { ...gainDetails, baseForm: "former" });
  const data = JSON.parse(JSON.stringify(await source.exportData()));

  const target = createStore();
  await target.save(former);
  assert.equal((await target.importData(data)).updated, 1);
  assert.equal((await target.list())[0].contexts[0].details.baseForm, "former");

  data.words[0].contexts[0].details = { baseForm: 5 };
  const fresh = createStore();
  await fresh.importData(data);
  assert.equal((await fresh.list())[0].contexts[0].details, null);
});

test("upgrading from version 2 keeps review progress", async () => {
  const indexedDB = new IDBFactory();
  await new Promise((resolve) => {
    const request = indexedDB.open("vocabulary", 2);
    request.onupgradeneeded = () => {
      const words = request.result.createObjectStore("words", { keyPath: "id" });
      words.createIndex("normalized", "normalized", { unique: true });
      words.createIndex("createdAt", "createdAt");
      words.createIndex("dueAt", "dueAt");
      request.result.createObjectStore("reviews", { autoIncrement: true })
        .createIndex("wordId", "wordId");
      words.add({
        id: "old",
        word: "former",
        normalized: "former",
        translation: "fost",
        contexts: [{ sentence: "A former boss.", url: "", title: "", translation: "fost", savedAt: 5 }],
        card: { due: 900, reps: 3 },
        dueAt: 900,
        createdAt: 5,
        updatedAt: 5
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const [word] = await createStore(indexedDB).listByDue();
  assert.equal(word.dueAt, 900);
  assert.equal(word.card.reps, 3);
  assert.deepEqual(word.forms, ["former"]);
});

test("edits a word and refuses to turn it into another saved word", async () => {
  const store = createStore();
  const { word } = await store.save(former);
  await store.save({ word: "gain", translation: "câștig" });

  const updated = await store.update(word.id, { word: "formerly", translation: "anterior" });
  assert.equal(updated.normalized, "formerly");
  assert.equal(updated.contexts[0].translation, "anterior");
  await assert.rejects(store.update(word.id, { word: "Gain", translation: "x" }), {
    code: "DUPLICATE_WORD"
  });
  await assert.rejects(store.update(word.id, { word: "", translation: "x" }), {
    code: "INVALID_WORD"
  });
});

test("deleting a word deletes its reviews", async () => {
  const store = createStore();
  const { word } = await store.save(former);
  await store.review(word.id, "good");
  await store.remove(word.id);
  assert.equal(await store.count(), 0);

  await store.save(former);
  assert.deepEqual((await store.exportData()).words[0].reviews, []);
});

test("the same word can be saved in two languages", async () => {
  const store = createStore();
  await store.save(former);
  const german = await store.save({ ...former, lang: "de", translation: "ehemalig" });
  assert.equal(german.status, "added");
  assert.equal((await store.save({ ...former, lang: "de", translation: "ehemalig" })).status, "unchanged");

  assert.equal((await store.find({ word: "former", lang: "de" })).word.translation, "ehemalig");
  assert.equal((await store.find({ word: "former" })).word.translation, "fost");
  assert.equal(await store.find({ word: "former", lang: "fr" }), null);
  assert.deepEqual((await store.listByDue({ lang: "de" })).map((word) => word.lang), ["de"]);
  assert.equal((await store.getDueSummary({ lang: "de" })).due, 1);
  assert.equal((await store.getDueSummary({ lang: "fr" })).due, 0);

  const target = createStore();
  const data = JSON.parse(JSON.stringify(await store.exportData()));
  assert.equal((await target.importData(data)).added, 2);
  assert.equal((await target.listByDue({ lang: "de" })).length, 1);
});

test("a sentence is saved with its translation", async () => {
  const store = createStore();
  const { word } = await store.save({ ...former, sentenceTranslation: "Primul, nu al doilea." });
  assert.equal(word.contexts[0].sentenceTranslation, "Primul, nu al doilea.");
});

test("export and import keep the most recent progress", async () => {
  const source = createStore();
  const { word } = await source.save(former);
  const reviewed = await source.review(word.id, "good");
  const data = JSON.parse(JSON.stringify(await source.exportData()));

  const target = createStore();
  await target.save(former);
  assert.equal((await target.importData(data)).updated, 1);
  assert.equal((await target.importData(data)).unchanged, 1);
  const [imported] = (await target.exportData()).words;
  assert.deepEqual(imported.card, reviewed.card);
  assert.equal(imported.reviews.length, 1);

  const fresh = createStore();
  data.words[0].card.stability = "broken";
  await fresh.importData(data);
  assert.equal((await fresh.list())[0].card, null);
  assert.equal((await createStore().importData({ ...data, version: 1 })).added, 1);
});
