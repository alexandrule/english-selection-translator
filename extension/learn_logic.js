// Pure helpers for the learn page.

import "./messages.js";
import { isLearning } from "./scheduler.js";

const { t } = globalThis.SelectionTranslatorMessages;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Words in their short learning steps may come back this much early, so a
// session can be finished without waiting.
export const LEARN_AHEAD_MS = 20 * MINUTE;

// `words` is sorted by due date.
export function pickNext(words, now) {
  return words.find((word) => word.dueAt <= now) ||
    words.find((word) => isLearning(word.card) && word.dueAt <= now + LEARN_AHEAD_MS) ||
    null;
}

// Shows a different saved sentence each time the word comes back.
export function pickContext(word) {
  const contexts = word.contexts.filter((context) => context.sentence);
  return contexts.length
    ? contexts[(word.card?.reps || 0) % contexts.length]
    : null;
}

// Saved sentences the provider has not described yet.
export function getMissingDetails(words) {
  return words.flatMap((word) => word.contexts
    .filter((context) => !context.details)
    .map((context) => ({ id: word.id, context })));
}

// "noun · base form: gain", leaving out a base form that adds nothing.
export function formatGrammar(word, details) {
  const parts = [details.partOfSpeech];
  if (details.baseForm.toLowerCase() !== word.word.toLowerCase()) {
    parts.push(t("base form: {word}", { word: details.baseForm }));
  }
  return parts.filter(Boolean).join(" · ");
}

export function getOtherTranslations(word) {
  return [...new Set(word.contexts.map((context) => context.translation))]
    .filter((translation) => translation && translation !== word.translation);
}

// Splits a sentence around the word so it can be highlighted.
export function splitSentence(sentence, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").exec(sentence);
  return match
    ? [
      sentence.slice(0, match.index),
      match[0],
      sentence.slice(match.index + match[0].length)
    ]
    : [sentence, "", ""];
}

export function filterWords(words, query) {
  const needle = fold(query.trim());
  return words.filter((word) =>
    fold(word.word).includes(needle) ||
    fold(word.translation).includes(needle)
  );
}

// Finds "câștig" when typing "castig".
function fold(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function formatInterval(ms) {
  // Round first, so just under a day is "1 day" and not "24 h".
  if (Math.round(ms / MINUTE) < 60) {
    return t("{count} min", { count: Math.max(1, Math.round(ms / MINUTE)) });
  }
  if (Math.round(ms / HOUR) < 24) {
    return t("{count} h", { count: Math.round(ms / HOUR) });
  }
  const days = Math.round(ms / DAY);
  if (days < 60) {
    return t("{count} day|{count} days", { count: days });
  }
  if (days < 365) {
    return t("{count} month|{count} months", { count: Math.round(days / 30) });
  }
  const years = Math.round(days / 36.5) / 10;
  return t("{count} year|{count} years", { count: years });
}

export function formatDue(word, now) {
  if (!word.card) {
    return t("New");
  }
  return word.dueAt <= now ? t("Due now") : t("Due in {time}", { time: formatInterval(word.dueAt - now) });
}
