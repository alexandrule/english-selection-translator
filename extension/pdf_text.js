// Finds the text around a selection in a PDF. A PDF has no paragraphs, only
// pieces of text placed on a page, so lines and paragraphs are worked out from
// where the pieces are:
//   { text, left, right, top, bottom, page, extra }
// in the order the PDF draws them. extra marks page headers and footers, when
// the PDF says so. pageText is the text of the same pages with one line of the
// PDF per line, which shows how the PDF uses hyphens.

// Text read on each side of the selection when looking for its sentence.
const SENTENCE_REACH = 1000;
const LINE_HYPHEN = /[\p{L}\p{N}][-\u2010\u00ad]$/u;
// Programs that break words do so far more often than this. In other PDFs a
// hyphen at the end of a line belongs to the word.
const MIN_BROKEN_LINES = 0.03;
const SENTENCE_END = /[.!?:][\p{Pe}\p{Pf}"'\d,\s*†‡]*$/u;
const BULLET = /^[•◦▪■●○‣\ue000-\uf8ff]/u;
const LIST_ITEM = /^([–—*-]|\(?\w{1,2}[.)])\s/u;
const CAPTION = /^(Figure|Fig\.|Table|Listing|Algorithm)\s/;

// start and end: { piece, offset }, where piece is an index.
export function findTextAround(pieces, start, end, pageText) {
  const { text, from, to } = joinAround(pieces, start, end, pageText);
  return {
    before: cleanGlyphs(text.slice(0, from)),
    selected: cleanGlyphs(text.slice(from, to)),
    after: cleanGlyphs(text.slice(to))
  };
}

// A double-click stops where a piece ends. Returns the ends of the whole word,
// also when it goes on in the next line, or null when nothing changes.
export function findWholeWord(pieces, start, end, pageText) {
  const { text, from, to, locate } = joinAround(pieces, start, end, pageText);
  if (!/^[\p{L}\p{M}]+$/u.test(text.slice(from, to))) {
    return null;
  }
  const before = text.slice(0, from).match(/[\p{L}\p{M}]*$/u)[0].length;
  const after = text.slice(to).match(/^[\p{L}\p{M}]*/u)[0].length;
  if (!before && !after) {
    return null;
  }
  const lastLetter = locate(to + after - 1);
  return {
    start: locate(from - before),
    end: { ...lastLetter, offset: lastLetter.offset + 1 }
  };
}

// Joins the lines of selected text.
export function joinLines(text, pageText) {
  const [first, ...rest] = text.split(/[^\S\n]*\n\s*/);
  return cleanGlyphs(rest.reduce((joined, line) => endLine(joined, line, pageText) + line, first));
}

// The text so far, ready for the next line: "trans-" + "lation" loses the
// hyphen, "well-" + "known" keeps it, other lines get a space.
function endLine(text, next, pageText) {
  if (!LINE_HYPHEN.test(text)) {
    return /\S(--|—)$/.test(text) ? text : `${text} `;
  }
  return keepsHyphen(text, next, pageText) ? text : text.slice(0, -1);
}

function keepsHyphen(text, next, pageText) {
  if (text.endsWith("\u00ad")) {
    return false;
  }
  const [, earlier, first] = text.match(/(\p{L}[-\u2010])?(\p{L}+).$/u) || [];
  const [second] = next.match(/^\p{L}+/u) || [];
  if (!first || !second || earlier) {
    return true;
  }
  const known = pageText.toLowerCase();
  if (known.includes(`${first}${second}`.toLowerCase())) {
    return false;
  }
  if (
    /^\p{Lu}/u.test(second) || /^(self|well)$/i.test(first) ||
    known.includes(`${first}-${second}`.toLowerCase())
  ) {
    return true;
  }
  const lines = pageText.split(/\s*\n/).filter((line) => line.length > 20);
  const broken = lines.filter((line) => LINE_HYPHEN.test(line)).length;
  return broken < lines.length * MIN_BROKEN_LINES;
}

// Many PDFs write "fi" and the like as one character, and bullets as symbols of
// their own.
function cleanGlyphs(text) {
  return text
    .replace(/[\ufb00-\ufb06]/g, (ligature) => ligature.normalize("NFKC"))
    .replace(/[\u00ad\ue000-\uf8ff\0]/g, "");
}

function joinAround(pieces, start, end, pageText) {
  const lines = linkLines(buildLines(pieces));
  const findPart = (index) => {
    for (const line of lines) {
      const part = line.parts.find(({ piece }) => piece === index);
      if (part) {
        return { line, part };
      }
    }
    throw new Error("The selected text is not on the page.");
  };
  const first = findPart(start.piece);
  const last = findPart(end.piece);

  const chain = [first.line];
  for (let length = 0; length < SENTENCE_REACH && chain[0].previous; length += chain[0].text.length) {
    chain.unshift(chain[0].previous);
  }
  for (let length = 0; length < SENTENCE_REACH && chain.at(-1).next; length += chain.at(-1).text.length) {
    chain.push(chain.at(-1).next);
  }

  const starts = [];
  let text = "";
  for (const line of chain) {
    text = text && endLine(text, line.text, pageText);
    starts.push(text.length);
    text += line.text;
  }

  const place = ({ line, part }, offset) => {
    const index = chain.indexOf(line);
    return index < 0 ? text.length : Math.min(starts[index] + part.start + offset, starts[index + 1] ?? text.length);
  };
  return {
    text,
    from: place(first, start.offset),
    to: place(last, end.offset),
    locate(position) {
      const index = starts.findLastIndex((lineStart) => lineStart <= position);
      const part = chain[index].parts.findLast((candidate) => candidate.start <= position - starts[index]);
      return { piece: part.piece, offset: position - starts[index] - part.start };
    }
  };
}

// Puts pieces that stand next to each other into lines. The columns of a page
// give separate lines.
function buildLines(pieces) {
  const lines = [];
  let spaced = false;
  pieces.forEach((piece, index) => {
    if (!piece.text.trim()) {
      spaced = true;
      return;
    }
    const line = lines.at(-1);
    // Pieces drawn one after the other belong together even when a justified
    // line spreads its words.
    if (line && continuesLine(line, piece, 1.5)) {
      addToLine(line, { ...piece, parts: [{ piece: index, start: 0 }] }, spaced);
    } else {
      lines.push({ ...piece, parts: [{ piece: index, start: 0 }] });
    }
    spaced = false;
  });

  // Some PDFs draw the bold words of a line later.
  for (const line of [...lines]) {
    const before = lines.find((other) => other !== line && continuesLine(other, line, 0.6));
    if (before) {
      addToLine(before, line, false);
      lines.splice(lines.indexOf(line), 1);
    }
  }
  return lines;
}

function continuesLine(line, piece, maxGap) {
  const height = Math.max(getHeight(line), getHeight(piece));
  const gap = piece.left - line.right;
  return line.page === piece.page && Boolean(line.extra) === Boolean(piece.extra) &&
    Math.abs(getMiddle(line) - getMiddle(piece)) < height / 2 &&
    gap > -height / 2 && gap < maxGap * height;
}

function addToLine(line, added, spaced) {
  const gap = added.left - line.right;
  const joiner = (spaced || gap > getHeight(added) / 6) && !/\s$/.test(line.text) ? " " : "";
  const start = line.text.length + joiner.length;
  line.parts.push(...added.parts.map((part) => ({ ...part, start: part.start + start })));
  // The longest piece gives the line its height; a footnote mark does not.
  if (added.text.length > (line.mainLength ?? line.text.length)) {
    line.mainLength = added.text.length;
    line.top = added.top;
    line.bottom = added.bottom;
  } else {
    line.mainLength ??= line.text.length;
  }
  line.text += joiner + added.text;
  line.right = Math.max(line.right, added.right);
}

// Sets previous and next on lines of the same paragraph.
function linkLines(lines) {
  for (const line of lines) {
    line.text = line.text.trimEnd();
    line.below = findLineBelow(line, lines);
  }
  const spacings = lines.filter(({ below }) => below)
    .map(({ below }) => below.spacing)
    .sort((a, b) => a - b);
  // Half of all lines are closer than this, so paragraphs of the page are too.
  const usual = spacings[Math.floor(spacings.length / 2)] || 1.2;

  for (const line of lines) {
    const next = line.below?.line;
    if (
      next && !next.previous && line.below.spacing < usual * 1.35 &&
      isSameKind(line, next) && !startsParagraph(line, next)
    ) {
      link(line, next);
    }
  }
  // A sentence that goes on in the next column or on the next page: the last
  // line is full, or the next paragraph starts in the middle of a sentence.
  // Page headers are lines on their own.
  lines.forEach((line, index) => {
    if (line.next || !line.previous || SENTENCE_END.test(line.text)) {
      return;
    }
    const next = lines.slice(index + 1).find((other) =>
      !other.previous && isSameKind(line, other) && !CAPTION.test(other.text) &&
      (other.next || SENTENCE_END.test(other.text)));
    const isFull = line.right > line.previous.right - getHeight(line) / 2;
    if (
      next && next.page <= line.page + 1 &&
      (/^\p{Ll}/u.test(next.text) || (isFull && next.next && !startsItem(line, next)))
    ) {
      link(line, next);
    }
  });
  return lines;
}

function link(line, next) {
  line.next = next;
  next.previous = line;
}

// The nearest line under this one, and how many letter heights lie between.
function findLineBelow(line, lines) {
  let below = null;
  for (const other of lines) {
    const spacing = (getMiddle(other) - getMiddle(line)) / getHeight(line);
    if (
      other.page === line.page && spacing > 0.6 && spacing < (below?.spacing ?? 4) &&
      other.text.trim().length > 2 &&
      Math.min(line.right, other.right) - Math.max(line.left, other.left) > getHeight(line)
    ) {
      below = { line: other, spacing };
    }
  }
  return below;
}

function isSameKind(line, other) {
  const ratio = getHeight(line) / getHeight(other);
  return Boolean(line.extra) === Boolean(other.extra) && ratio > 0.88 && ratio < 1.14;
}

// A new paragraph, heading or list item: the line before ended early, although
// there was room for the next word.
function startsParagraph(line, next) {
  if (startsItem(line, next)) {
    return true;
  }
  if (/^\p{Ll}/u.test(next.text)) {
    return false;
  }
  const edge = Math.max(line.right, next.right, next.below?.line.right ?? 0);
  const letterWidth = (next.right - next.left) / next.text.length;
  const firstWord = next.text.match(/^\S+/)[0].length;
  return edge - line.right > (firstWord + 2) * letterWidth;
}

function startsItem(line, next) {
  return BULLET.test(next.text) || (LIST_ITEM.test(next.text) && SENTENCE_END.test(line.text));
}

function getHeight({ top, bottom }) {
  return bottom - top;
}

function getMiddle({ top, bottom }) {
  return (top + bottom) / 2;
}
