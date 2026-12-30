// The Portuguese model mixes European Portuguese into its Brazilian translations,
// such as "telemóvel" for "celular". Puts the Brazilian way in its place.
import { BRAZILIAN_WORDS } from "./brazilian_words.js";

const WORDS = new Map(Object.entries(BRAZILIAN_WORDS).map(([from, to]) => [from.toLowerCase(), to]));
const LISTED = matchWords(Object.keys(BRAZILIAN_WORDS).join("|"));
// "está a chorar" is "está chorando" in Brazil. Not "está a mulher".
const ACTION = matchWords(
  "(est(?:ou|ás|á|amos|ão|ava|avas|ávamos|avam|ive|eve|iveram|ar|arei|ará|arão|aria|eja|ejam|ivesse|ivessem)) a " +
  "(?!(?:colher|mulher|par)(?!\\p{L}))(\\p{L}*)([aei])r"
);

function matchWords(source) {
  return new RegExp(`(?<![\\p{L}\\p{N}-])(?:${source})(?![\\p{L}\\p{N}-])`, "giu");
}

// parts: where the selected word is in the text. They move along with it.
export function toBrazilian(text, parts = []) {
  const listed = replace(text, parts, LISTED, ([from]) => matchCase(WORDS.get(from.toLowerCase()), from));
  return replace(listed.text, listed.parts, ACTION, ([, be, stem, vowel]) => `${be} ${stem}${vowel}ndo`);
}

function replace(text, parts, pattern, translate) {
  let result = "";
  let done = 0;
  const moved = parts.map((part) => ({ ...part }));
  for (const match of text.matchAll(pattern)) {
    const [from] = match;
    const to = translate(match);
    const start = match.index;
    const end = start + from.length;
    result += text.slice(done, start);
    parts.forEach((part, index) => {
      if (part.end <= start) {
        return;
      }
      const inside = part.start < end &&
        alignPart(from, to, Math.max(part.start - start, 0), Math.min(part.end, end) - start);
      const shift = result.length + to.length - end;
      if (part.start >= start) {
        moved[index].start = inside ? result.length + inside.start : part.start + shift;
      }
      moved[index].end = part.end <= end ? result.length + inside.end : part.end + shift;
    });
    result += to;
    done = end;
  }
  return { text: result + text.slice(done), parts: moved };
}

// Where the words from `start` to `end` of a phrase are in its replacement:
// "ecrã" in "no ecrã" is "tela" in "na tela".
function alignPart(from, to, start, end) {
  const own = WORDS.get(from.slice(start, end).toLowerCase());
  const found = own ? to.toLowerCase().indexOf(own.toLowerCase()) : -1;
  if (found >= 0) {
    return { start: found, end: found + own.length };
  }
  // By counting the words before and after it. In between, the number of words
  // can change, as from "casa de banho" to "banheiro".
  const words = to.split(" ");
  const last = Math.max(words.length - countWords(from.slice(end)), 1);
  const first = Math.min(countWords(from.slice(0, start)), last - 1);
  const offset = words.slice(0, first).join(" ").length + (first ? 1 : 0);
  return { start: offset, end: words.slice(0, last).join(" ").length };
}

function countWords(text) {
  return text.split(" ").filter(Boolean).length;
}

function matchCase(text, like) {
  if (like.length > 1 && like === like.toUpperCase()) {
    return text.toUpperCase();
  }
  return like[0] === like[0].toUpperCase() ? text[0].toUpperCase() + text.slice(1) : text;
}
