// The Portuguese model mixes European words into its Brazilian translations, such
// as "telemóvel" for "celular". Puts the Brazilian ones in their place.
import { BRAZILIAN_WORDS } from "./brazilian_words.js";

const PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}-])(?:${Object.keys(BRAZILIAN_WORDS).join("|")})(?![\\p{L}\\p{N}-])`,
  "giu"
);
const WORDS = new Map(Object.entries(BRAZILIAN_WORDS).map(([from, to]) => [from.toLowerCase(), to]));

// parts: where the selected word is in the text. They move along with it.
export function toBrazilian(text, parts = []) {
  let result = "";
  let done = 0;
  const moved = parts.map((part) => ({ ...part }));
  for (const match of text.matchAll(PATTERN)) {
    const [from] = match;
    const to = matchCase(WORDS.get(from.toLowerCase()), from);
    const start = match.index;
    const end = start + from.length;
    result += text.slice(done, start);
    parts.forEach((part, index) => {
      if (part.start >= start && part.start < end) {
        moved[index].start = result.length + skipWords(to, countWords(from.slice(0, part.start - start)));
      } else if (part.start >= end) {
        moved[index].start = part.start + result.length + to.length - end;
      }
      if (part.end > start && part.end <= end) {
        moved[index].end = result.length + to.length;
      } else if (part.end > end) {
        moved[index].end = part.end + result.length + to.length - end;
      }
    });
    result += to;
    done = end;
  }
  return { text: result + text.slice(done), parts: moved };
}

function countWords(text) {
  return text.split(" ").length - 1;
}

// Where the word after the first `count` words starts: "no ecrã" with only
// "ecrã" selected becomes "na tela" with only "tela" selected.
function skipWords(text, count) {
  const words = text.split(" ");
  const skipped = Math.min(count, words.length - 1);
  return words.slice(0, skipped).join(" ").length + (skipped ? 1 : 0);
}

function matchCase(text, like) {
  if (like.length > 1 && like === like.toUpperCase()) {
    return text.toUpperCase();
  }
  return like[0] === like[0].toUpperCase() ? text[0].toUpperCase() + text.slice(1) : text;
}
