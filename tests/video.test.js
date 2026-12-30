import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const context = vm.createContext({ Intl });
context.globalThis = context;
for (const name of ["content_logic.js", "content_video.js"]) {
  vm.runInContext(await readFile(new URL(`../extension/${name}`, import.meta.url), "utf8"), context);
}
const { SelectionTranslatorContentLogic: logic, SelectionTranslatorVideo: video } = context;

// Objects made in the other context have another Object.prototype.
const plain = (value) => JSON.parse(JSON.stringify(value));

function locate(shown, word, around = {}) {
  const found = video.locateCaptionSentence({ shown, word, start: shown.indexOf(word), ...around }, logic);
  assert.ok(found.sentence.startsWith(word, found.start), `"${word}" at ${found.start} in "${found.sentence}"`);
  return found.sentence;
}

test("only captions in English or an unknown language are used", () => {
  for (const language of ["en", "en-GB", "EN_us", "", "und", undefined]) {
    assert.equal(video.isEnglish(language), true, language);
  }
  for (const language of ["ro", "eng-x", "fr-CA", "zh"]) {
    assert.equal(video.isEnglish(language), false, language);
  }
});

test("words keep their apostrophes and hyphens, other scripts are skipped", () => {
  assert.deepEqual(
    plain(video.findWords("- Don’t, well-known. 你好 42 café")).map(({ word }) => word),
    ["Don’t", "well-known", "café"]
  );
  assert.deepEqual(plain(video.findWords("(the) bank"))[1], { word: "bank", index: 6 });
});

test("a sentence is joined across captions", () => {
  assert.equal(
    locate("the bank of the river\nbefore she went to work.", "bank", {
      earlier: ["Every morning Anna walked along", "It was cold."],
      later: ["Then it rained."]
    }),
    "Every morning Anna walked along the bank of the river before she went to work."
  );
  assert.equal(
    locate("She turned down", "down", { later: ["the offer, because", "the pay was low.", "Nobody knew."] }),
    "She turned down the offer, because the pay was low."
  );
  assert.equal(locate("He went to...", "went", { later: ["...the bank."] }), "He went to... ...the bank.");
});

test("each speaker has their own sentence", () => {
  assert.equal(locate("- Did you save any money\n- No, the bank was closed", "bank"), "- No, the bank was closed");
  assert.equal(locate(">> Where to?\n>> The bank.", "bank"), ">> The bank.");
});

test("captions without punctuation keep only the nearest words", () => {
  const words = (from, to) => Array.from({ length: to - from }, (_, index) => `w${from + index}`).join(" ");
  assert.equal(
    locate("the bank is", "bank", { earlier: [words(0, 40)], later: [words(50, 90)] }),
    `${words(31, 40)} the bank is ${words(50, 59)}`
  );
});

test("lines repeated by captions that scroll up are used once", () => {
  assert.equal(
    locate("we walked to the bank\nof the river", "river", {
      earlier: ["yesterday, at noon,\nwe walked to the bank"],
      later: ["of the river\nand sat down."]
    }),
    "yesterday, at noon, we walked to the bank of the river and sat down."
  );
});

test("the text a player showed before is remembered", () => {
  let heard = null;
  const show = (text, time) => {
    heard = video.rememberCaption(heard, text, time);
    return heard?.text.replace(/\n/g, " ");
  };
  show("we walked", 1);
  show("we walked to", 1.3);
  show("", 1.5);
  show("we walked to\nthe", 2);
  show("we walked to\nthe bank of", 2.5);
  assert.equal(show("the bank of\nthe", 3), "we walked to the bank of the");
  // After a jump in the video, or a long pause, the text starts again.
  assert.equal(show("hello there", 60), "hello there");
  assert.equal(show("back again", 5), "back again");
  for (let time = 5; time < 1000; time += 1) {
    show(`word${time} other${time}`, time);
  }
  assert.ok(heard.text.length <= 500);
});

test("neighbours come from the track, up to a pause", () => {
  const cue = (startTime, endTime, text) => ({ startTime, endTime, text });
  const cues = [
    cue(0, 1, "far"), cue(10, 12, "one"), cue(12, 14, "two\nlines"), cue(14, 16, "three"), cue(16, 18, "four"),
    cue(30, 31, "late")
  ];
  const find = (shown, time) => plain(video.findNeighbours(cues, shown, time, ({ text }) => text));
  assert.deepEqual(find("two lines", 13), { earlier: ["one"], later: ["three", "four"] });
  assert.equal(find("another text", 13), null);
  assert.equal(find("two lines", 40), null);
});

test("cue settings place a caption as the browser does", () => {
  assert.deepEqual(plain(video.placeCue({})), { left: "0%", width: "100%", textAlign: "center" });
  assert.deepEqual(
    plain(video.placeCue({ line: 10, snapToLines: false, position: 30, align: "center", size: 100 })),
    { left: "0%", width: "60%", textAlign: "center", top: "10%" }
  );
  assert.deepEqual(
    plain(video.placeCue({ line: 0, align: "start", position: 10, size: 50 })),
    { left: "10%", width: "50%", textAlign: "left", top: "0em" }
  );
  assert.equal(video.placeCue({ line: -1 }).top, undefined);
});
