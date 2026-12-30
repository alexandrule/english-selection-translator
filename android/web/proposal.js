// What a web page says is selected on it. Pages can make this up, so it only
// counts as text to offer a translation for, and only in this shape.
const MAX_TEXT_LENGTH = 10_001;
const MAX_SENTENCE_LENGTH = 2_000;
const MAX_TITLE_LENGTH = 300;
const NOTHING = { kind: "none", text: "", sentence: "", start: 0, rect: null, title: "" };

export function readProposal(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return NOTHING;
  }
  const kind = ["selection", "word"].find((known) => known === data?.kind);
  const text = readText(data?.text, MAX_TEXT_LENGTH).trim();
  const rect = readRect(data?.rect);
  if (!kind || !text || !rect) {
    return NOTHING;
  }
  const sentence = readText(data.sentence, MAX_SENTENCE_LENGTH);
  return {
    kind,
    id: Number.isInteger(data.id) ? data.id : 0,
    text,
    sentence,
    start: Number.isInteger(data.start) && data.start >= 0 && data.start < sentence.length ? data.start : 0,
    rect,
    title: readText(data.title, MAX_TITLE_LENGTH)
  };
}

function readText(value, maxLength) {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function readRect(value) {
  const [left, top, width, height] = ["left", "top", "width", "height"]
    .map((name) => value?.[name])
    .map((number) => Number.isFinite(number) ? Math.max(-1e5, Math.min(number, 1e5)) : NaN);
  if ([left, top, width, height].some(Number.isNaN) || width < 0 || height < 0) {
    return null;
  }
  return { left, top, width, height, right: left + width, bottom: top + height };
}
