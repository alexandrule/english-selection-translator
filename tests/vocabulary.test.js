import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";

import {
  MAX_CONTEXTS,
  createVocabularyStore,
  normalizeWord
} from "../extension/vocabulary_store.js";

const { canSaveWord, pickSentence } = globalThis.SelectionTranslatorContentLogic;

function createStore(indexedDB = new IDBFactory()) {
  let clock = 1_000;
  return createVocabularyStore({ indexedDB, now: () => ++clock });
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
