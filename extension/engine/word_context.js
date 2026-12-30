// Translates a word in the meaning it has in its sentence: the word is marked
// with a tag, the whole sentence is translated, and the engine moves the tag to
// the matching words of the translation.

const EDGE_PUNCTUATION = /^[\s\p{P}]+|[\s\p{P}]+$/gu;
// Longer sentences are mostly page text without punctuation, such as menus.
export const MAX_SENTENCE_LENGTH = 600;

const MAX_CHANGED_WORDS = 2;
// Small words next to a word, and the Japanese endings that belong to it.
const PARTICLE = {
  ja: /^(は|が|を|に|で|と|も|の|へ|から|まで|より|や)$/,
  // Also numbers and places: they change along with the word next to them.
  zh: /^[了的在是把被過过著着中上下里裡内內一二两兩三四五六七八九十个個]$/
};
const JAPANESE_ENDING = /^(っ|た|て|だ|し|い|く|さ|る|う|ます|まし|ました|ませ|です|でし|でした|ない|なかっ|なく|れ|られ|せ|させ|する|すぎ|すぎる)$/;
// One or two letters of a longer word or a piece of grammar.
const JAPANESE_SCRAP = /^\p{Script=Hiragana}{1,2}$/u;

// The engine garbles text in capitals, so headlines and warnings are translated
// in normal letters. A single word stays, because it can be a name like "NASA".
// Keeps the length, so positions in the text stay right.
export function lowerCapitals(text) {
  return text.replace(/[^.!?]+/g, (sentence) => {
    const countWords = (letters) => sentence.match(new RegExp(`\\p{Lu}{${letters},}`, "gu"))?.length || 0;
    const isShouted = !/\p{Ll}/u.test(sentence) && (countWords(4) > 1 || countWords(2) > 2);
    if (!isShouted) {
      return sentence;
    }
    const lowered = sentence.toLowerCase()
      .replace(/\p{L}/u, (letter) => letter.toUpperCase())
      .replace(/\bi\b/g, "I");
    return lowered.length === sentence.length ? lowered : sentence;
  });
}

// Where the selected word is in the sentence, or -1.
export function locateWord(sentence, word, start) {
  if (!word || !sentence || sentence.length > MAX_SENTENCE_LENGTH || sentence === word) {
    return -1;
  }
  return sentence.startsWith(word, start) ? start : sentence.indexOf(word);
}

export function markWord(sentence, word, start) {
  const end = start + word.length;
  return `${escapeHtml(sentence.slice(0, start))}<b>${escapeHtml(word)}</b>${escapeHtml(sentence.slice(end))}`;
}

export function quoteWord(sentence, word, start) {
  return `${sentence.slice(0, start)}“${word}”${sentence.slice(start + word.length)}`;
}

export function readQuotedWord(text) {
  return /[“「『"«]([^“”「」『』"«»]+)[”」』"»]/.exec(text)?.[1] || "";
}

// Where the sentence uses this word, whatever its capital letters.
export function findPart(sentence, word) {
  const needle = word.replace(EDGE_PUNCTUATION, "").toLowerCase();
  const haystack = sentence.toLowerCase();
  // Lower case can change the length of a text, for example of "İ".
  if (!needle || haystack.length !== sentence.length) {
    return null;
  }
  for (let start = haystack.indexOf(needle); start >= 0; start = haystack.indexOf(needle, start + 1)) {
    const end = start + needle.length;
    if (isBoundary(sentence, start) && isBoundary(sentence, end)) {
      return { start, end };
    }
  }
  return null;
}

// Finds the word by what changes in the translation when other words take its
// place. sentence: the translation; others: the translations with other words.
// Each change covers at least the word, so what they share is closest to it.
// Gives null when that is still too much to be one word.
export function findChangedPart(sentence, others, language) {
  const segments = [...new Intl.Segmenter(language, { granularity: "word" }).segment(sentence)]
    .map(({ segment }) => segment);
  let first = 0;
  let last = segments.length;
  for (const other of others) {
    const [start, end] = findChange(segments, [...new Intl.Segmenter(language, { granularity: "word" }).segment(other)]
      .map(({ segment }) => segment));
    first = Math.max(first, start);
    last = Math.min(last, end);
  }
  const isWord = (segment) => /[\p{L}\p{N}]/u.test(segment);
  const particle = PARTICLE[language.split("-")[0]];
  const isEdge = (segment) => !isWord(segment) || Boolean(particle?.test(segment));
  const isEnding = (segment = "") => language === "ja" && JAPANESE_ENDING.test(segment);
  while (first < last && isEdge(segments[first])) {
    first += 1;
  }
  while (first < last && isEdge(segments[last - 1])) {
    last -= 1;
  }
  const words = segments.slice(first, last).filter((segment) => isWord(segment) && !isEnding(segment)).length;
  if (!words || words > MAX_CHANGED_WORDS || words > segments.filter(isWord).length / 2) {
    return null;
  }
  while (isEnding(segments[last])) {
    last += 1;
  }
  const text = segments.slice(first, last).join("");
  if (JAPANESE_SCRAP.test(text)) {
    return null;
  }
  const start = segments.slice(0, first).join("").length;
  return { start, end: start + text.length };
}

function findChange(segments, others) {
  let start = 0;
  while (start < Math.min(segments.length, others.length) && segments[start] === others[start]) {
    start += 1;
  }
  let end = 0;
  while (end < Math.min(segments.length, others.length) - start && segments.at(-1 - end) === others.at(-1 - end)) {
    end += 1;
  }
  return [start, segments.length - end];
}

// Not in the middle of a word. Languages without spaces have no such places.
function isBoundary(text, index) {
  const spaced = /[\p{L}\p{M}\p{N}]/u;
  const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
  const [before = "", after = ""] = [text[index - 1], text[index]];
  return !spaced.test(before) || !spaced.test(after) || unspaced.test(before) || unspaced.test(after);
}

// Reads the translated sentence and the word in it from the engine's output.
// `word` is "" when the engine could not tell which words belong to it.
export function readMarkedTranslation(html) {
  const parts = [];
  let text = "";
  for (const piece of html.split(/(<b>.*?<\/b>)/su)) {
    const marked = piece.startsWith("<b>");
    const value = unescapeHtml(piece.replace(/<\/?b>/g, ""));
    if (marked) {
      const part = trimRange(value, text.length) || wordBefore(text, value);
      if (part && !parts.some(({ start }) => start === part.start)) {
        parts.push(part);
      }
    }
    text += value;
  }
  return {
    text,
    parts,
    // Split verbs: "lehnte … ab".
    word: parts.map(({ start, end }) => text.slice(start, end)).join(" … ")
  };
}

function trimRange(value, offset) {
  const trimmed = value.replace(EDGE_PUNCTUATION, "");
  if (!trimmed) {
    return null;
  }
  const start = offset + value.indexOf(trimmed);
  return { start, end: start + trimmed.length };
}

// The engine often puts the tag on the punctuation right after the word.
function wordBefore(text, value) {
  const match = value.trim() && !/^\s/.test(value) && /[^\s\p{P}]+$/u.exec(text);
  return match ? { start: match.index, end: text.length } : null;
}

function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function unescapeHtml(value) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
