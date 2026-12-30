export const HINTS = {
  alone: "Without its sentence, this is only one possible meaning. For the right one, select the whole sentence and tap the word here.",
  tap: "Tap a word above to see what it means in this sentence."
};

const MAX_TAPPED_LENGTH = 600;

// Says what a translation without its sentence is worth, and how to get better.
export function getHint(text, { canSaveWord }) {
  if (canSaveWord(text)) {
    return HINTS.alone;
  }
  return text.length <= MAX_TAPPED_LENGTH ? HINTS.tap : "";
}

// The word of a text node at this place on the screen, if any.
export function findTappedWord(node, x, y, { findWords }) {
  const range = document.createRange();
  return findWords(node.data).find(({ word, index }) => {
    range.setStart(node, index);
    range.setEnd(node, index + word.length);
    return [...range.getClientRects()].some(({ left, top, right, bottom }) =>
      x >= left - 2 && x <= right + 2 && y >= top && y <= bottom);
  });
}
