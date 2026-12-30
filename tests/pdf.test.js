import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  describeFailure, getFileName, getReaderPath, looksLikePdf, parsePdfAddress
} from "../extension/pdf_source.js";
import { findTextAround, findWholeWord, joinLines } from "../extension/pdf_text.js";
import { CONTEXT_MENU_ID, translateContextMenuSelection } from "../extension/service_logic.js";

const LETTER = 5;

// Lines of a page, each [text, left, top]. Letters are 5 wide and 10 high.
function layOut(lines) {
  return lines.map(([text, left, top, extra = {}]) => ({
    text, left, top, right: left + text.length * LETTER, bottom: top + 10, page: 1, extra: false, ...extra
  }));
}

function findAround(lines, word, pageText = lines.map(([text]) => text).join("\n")) {
  const pieces = layOut(lines);
  const piece = pieces.findIndex(({ text }) => text.includes(word));
  const offset = pieces[piece].text.indexOf(word);
  const { before, selected, after } = findTextAround(
    pieces, { piece, offset }, { piece, offset: offset + word.length }, pageText
  );
  assert.equal(selected, word);
  return `${before}[${selected}]${after}`;
}

test("the text around a PDF word goes on over the lines of its paragraph", () => {
  assert.equal(findAround([
    ["He sat on the bank of", 0, 0],
    ["the river and looked at", 0, 12],
    ["the water.", 0, 24]
  ], "looked"), "He sat on the bank of the river and [looked] at the water.");
});

test("pieces of one PDF line are joined with the spaces between them", () => {
  assert.equal(findAround([
    ["He sat", 0, 0],
    [" ", 30, 0],
    ["on", 35, 0],
    ["the bank", 50, 0],
    ["s", 90, 0]
  ], "bank"), "He sat on the [bank]s");
});

test("words broken at the end of a PDF line are put together", () => {
  const lines = [
    ["In this paper we present a trans-", 0, 0],
    ["lation of the whole of a well-", 0, 12],
    ["known text that is read by self-", 0, 24],
    ["taught readers of the book", 0, 36]
  ];
  assert.equal(
    findAround(lines, "text", `${lines.map(([text]) => text).join("\n")}\nother well-known work`),
    "In this paper we present a translation of the whole of a well-known [text] that is read by self-taught readers of the book"
  );
});

test("a PDF that does not break words keeps the hyphens at the end of lines", () => {
  const plain = "A line of a text that never breaks its words\n".repeat(60);
  assert.equal(joinLines("a long-\nterm plan", plain), "a long-term plan");
  assert.equal(joinLines("a long-\nterm plan", `${plain}the longterm view`), "a longterm plan");
});

test("a double-click on a broken word finds both parts", () => {
  const pieces = layOut([["the Col-", 0, 0], ["laboration Suite", 0, 12]]);
  const whole = { start: { piece: 0, offset: 4 }, end: { piece: 1, offset: 10 } };
  const pageText = "the Col-\nlaboration Suite";
  assert.deepEqual(findWholeWord(pieces, { piece: 0, offset: 4 }, { piece: 0, offset: 7 }, pageText), whole);
  assert.deepEqual(findWholeWord(pieces, { piece: 1, offset: 0 }, { piece: 1, offset: 10 }, pageText), whole);
  assert.equal(findWholeWord(pieces, { piece: 1, offset: 11 }, { piece: 1, offset: 16 }, pageText), null);
});

test("headings, new paragraphs and list items stay out of the text", () => {
  const lines = [
    ["2 Methods", 0, 0],
    ["The first paragraph fills its whole line", 0, 30],
    ["and ends here.", 0, 42],
    ["Another one starts on the next line and it", 0, 54],
    ["goes on.", 0, 66],
    ["• An item of a list", 0, 78]
  ];
  assert.equal(findAround(lines, "ends"), "The first paragraph fills its whole line and [ends] here.");
  assert.equal(findAround(lines, "goes"), "Another one starts on the next line and it [goes] on.");
});

test("a sentence goes on in the next column, past the page header", () => {
  const lines = [
    ["JOURNAL OF TESTS", 100, 0, { extra: true }],
    ["The left column has some words and", 0, 30],
    ["its last sentence is not finished as", 0, 42],
    ["it goes on in the other column of it.", 220, 30],
    ["This is something else on the page.", 220, 42]
  ];
  assert.match(
    findAround(lines, "finished"),
    /^The left column has some words and its last sentence is not \[finished\] as it goes on in the other column of it\./
  );
});

test("two columns next to each other are not mixed", () => {
  const lines = [
    ["One line on the left side", 0, 0],
    ["and its second line.", 0, 12],
    ["One line on the right side", 220, 0],
    ["and what follows it.", 220, 12]
  ];
  assert.equal(findAround(lines, "second"), "One line on the left side and its [second] line.");
  assert.equal(findAround(lines, "follows"), "One line on the right side and what [follows] it.");
});

test("joined letters of a PDF font become normal letters", () => {
  assert.equal(joinLines("the e\ufb03cient \ufb01le"), "the efficient file");
});

test("the reader opens only web and file addresses", () => {
  assert.equal(parsePdfAddress("https://example.com/a.pdf").href, "https://example.com/a.pdf");
  assert.equal(parsePdfAddress("file:///home/a.pdf").protocol, "file:");
  for (const address of [
    "javascript:alert(1)", "data:application/pdf,x", "blob:https://example.com/1",
    "chrome-extension://abc/reader.html", "ftp://example.com/a.pdf", "a.pdf", ""
  ]) {
    assert.equal(parsePdfAddress(address), null, address);
  }
});

test("the address of a PDF survives the way into the reader", () => {
  const address = "https://example.com/a.pdf?x=1&file=2#page=3";
  const url = new URL(getReaderPath(address), "chrome-extension://abc/");
  assert.equal(url.searchParams.get("file"), address);
  assert.equal(getFileName("https://example.com/dir/My%20file.pdf?x=1"), "My file.pdf");
  assert.equal(getFileName("https://example.com/100%.pdf"), "100%.pdf");
  assert.equal(looksLikePdf("https://example.com/A.PDF?x=1"), true);
  assert.equal(looksLikePdf("https://example.com/a.html?f=a.pdf"), false);
  assert.equal(looksLikePdf(undefined), false);
});

test("each failure to open a PDF has its own message", () => {
  const invalid = { name: "InvalidPDFException" };
  assert.match(describeFailure(invalid), /not a PDF/);
  assert.match(describeFailure(invalid, { contentType: "text/html; charset=utf-8" }), /sign in/);
  assert.match(describeFailure(invalid, { isLocal: true }), /Choose another one/);
  assert.match(describeFailure({ status: 401 }), /sign in/);
  assert.match(describeFailure({ status: 403 }), /did not allow/);
  assert.match(describeFailure({ status: 404 }), /no PDF at this address/);
  assert.match(describeFailure({ status: 500 }), /error 500/);
  assert.match(describeFailure({ status: 0 }), /internet connection/);
});

function translateMenuSelection(sendTabMessage) {
  const sent = [];
  return translateContextMenuSelection(
    { menuItemId: CONTEXT_MENU_ID, selectionText: "al- ternative", frameId: 6 },
    { id: 1 },
    {
      provider: "claude",
      sendTabMessage,
      sendNativeMessage: async (_host, payload) => {
        sent.push(payload.text);
        return { id: payload.id, ok: true, translation: "x" };
      }
    }
  ).then((result) => ({ result, sent }));
}

test("the menu shows its popup around Chrome's PDF viewer, whose frame has no script", async () => {
  const frames = [];
  const { result } = await translateMenuSelection(async (_tab, message, frameId) => {
    if (frameId !== 0) {
      throw new Error("Receiving end does not exist.");
    }
    frames.push(message.type);
  });
  assert.equal(result.handled, true);
  assert.deepEqual(frames, ["SHOW_TRANSLATION_LOADING", "SHOW_TRANSLATION_RESULT"]);
});

test("the menu says when the tab cannot show a popup, and translates nothing", async () => {
  const { result, sent } = await translateMenuSelection(async () => {
    throw new Error("Receiving end does not exist.");
  });
  assert.deepEqual(result, { handled: true, shown: false });
  assert.deepEqual(sent, []);
});

test("the menu translates the text as the PDF reader reads it", async () => {
  const { sent } = await translateMenuSelection(async () => ({ ok: true, text: "alternative" }));
  assert.deepEqual(sent, ["alternative"]);
});

test("web pages cannot open the PDF reader", async () => {
  const manifest = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  assert.doesNotMatch(JSON.stringify(manifest.web_accessible_resources ?? []), /reader|vendor|\*/);
});
