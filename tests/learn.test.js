import assert from "node:assert/strict";
import test from "node:test";

import {
  LEARN_AHEAD_MS,
  filterWords,
  formatDue,
  formatGrammar,
  formatInterval,
  getMissingDetails,
  getOtherTranslations,
  pickContext,
  pickNext,
  splitSentence
} from "../extension/learn_logic.js";
import { cleanCard, previewReviews, scheduleReview } from "../extension/scheduler.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.parse("2026-12-06T12:00:00Z");

test("better ratings bring a word back later", () => {
  const due = previewReviews(null, NOW).map((preview) => preview.dueAt - NOW);
  assert.deepEqual(due, [...due].sort((a, b) => a - b));
  assert.equal(due[0], MINUTE);
  assert.ok(due[3] >= DAY);
});

test("intervals grow with successful reviews and shrink after forgetting", () => {
  let card = scheduleReview(null, "easy", NOW);
  const first = card.due - NOW;
  card = scheduleReview(card, "good", card.due);
  assert.ok(card.due - card.last_review > first);
  const forgotten = scheduleReview(card, "again", card.due);
  assert.ok(forgotten.due - forgotten.last_review < DAY);
  assert.deepEqual(cleanCard(JSON.parse(JSON.stringify(card))), card);
  assert.equal(cleanCard({ ...card, state: 9 }), null);
});

test("picks due words first, then words still being learned", () => {
  const learning = { id: "learning", card: scheduleReview(null, "good", NOW) };
  learning.dueAt = learning.card.due;
  const later = { id: "later", card: scheduleReview(null, "easy", NOW), dueAt: NOW + MINUTE };
  const due = { id: "due", card: null, dueAt: NOW };

  assert.equal(pickNext([due, later, learning], NOW).id, "due");
  assert.equal(pickNext([later, learning], NOW).id, "learning");
  assert.equal(pickNext([learning], NOW - LEARN_AHEAD_MS), null);
  assert.equal(pickNext([later], NOW), null);
});

test("highlights the whole word in a sentence", () => {
  assert.deepEqual(splitSentence("The party loves Art.", "art"), ["The party loves ", "Art", "."]);
  assert.deepEqual(splitSentence("I write C++ daily", "C++"), ["I write ", "C++", " daily"]);
  assert.deepEqual(splitSentence("Nothing here", "art"), ["Nothing here", "", ""]);
});

test("rotates sentences and lists other translations", () => {
  const word = {
    translation: "fost",
    contexts: [
      { sentence: "One.", translation: "fost" },
      { sentence: "", translation: "anterior" },
      { sentence: "Two.", translation: "anterior" }
    ]
  };
  assert.equal(pickContext(word).sentence, "One.");
  assert.equal(pickContext({ ...word, card: { reps: 1 } }).sentence, "Two.");
  assert.equal(pickContext({ contexts: [] }), null);
  assert.deepEqual(getOtherTranslations(word), ["anterior"]);
});

test("search ignores case and Romanian diacritics", () => {
  const words = [{ word: "Gain", translation: "câștig" }, { word: "former", translation: "fost" }];
  assert.equal(filterWords(words, "castig")[0].word, "Gain");
  assert.equal(filterWords(words, " FORM ")[0].word, "former");
  assert.equal(filterWords(words, "").length, 2);
});

test("describes grammar and finds sentences without details", () => {
  const details = { partOfSpeech: "noun", baseForm: "gain" };
  assert.equal(formatGrammar({ word: "gains" }, details), "noun · base form: gain");
  assert.equal(formatGrammar({ word: "Gain" }, details), "noun");
  const missing = { sentence: "Two." };
  assert.deepEqual(
    getMissingDetails([{ id: "1", contexts: [{ sentence: "One.", details }, missing] }]),
    [{ id: "1", context: missing }]
  );
});

test("formats intervals", () => {
  assert.equal(formatInterval(MINUTE), "1 min");
  assert.equal(formatInterval(DAY), "1 day");
  assert.equal(formatInterval(DAY - 5_000), "1 day");
  assert.equal(formatInterval(60 * MINUTE - 5_000), "1 h");
  assert.equal(formatInterval(90 * DAY), "3 months");
  assert.equal(formatInterval(365 * DAY), "1 year");
  assert.equal(formatDue({ card: null, dueAt: 0 }, NOW), "New");
  assert.equal(formatDue({ card: {}, dueAt: NOW + 2 * DAY }, NOW), "Due in 2 days");
});
