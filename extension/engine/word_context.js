// Translates a word in the meaning it has in its sentence: the word is marked
// with a tag, the whole sentence is translated, and the engine moves the tag to
// the matching words of the translation.

const EDGE_PUNCTUATION = /^[\s\p{P}]+|[\s\p{P}]+$/gu;
// Longer sentences are mostly page text without punctuation, such as menus.
export const MAX_SENTENCE_LENGTH = 600;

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
