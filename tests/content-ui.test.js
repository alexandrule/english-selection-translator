import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

async function loadUi() {
  const messagesSource = await readFile(new URL("../extension/messages.js", import.meta.url), "utf8");
  const popupTexts = await readFile(new URL("../extension/messages/popup.js", import.meta.url), "utf8");
  const logicSource = await readFile(
    new URL("../extension/content_logic.js", import.meta.url),
    "utf8"
  );
  const uiSource = await readFile(
    new URL("../extension/content_ui.js", import.meta.url),
    "utf8"
  );
  const context = vm.createContext({
    globalThis: {},
    setTimeout,
    clearTimeout,
    Intl
  });
  context.globalThis = context;
  vm.runInContext(messagesSource, context);
  vm.runInContext(popupTexts, context);
  vm.runInContext(logicSource, context);
  vm.runInContext(uiSource, context);
  return context;
}

test("content UI renders inside a Shadow DOM surface", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const document = new FakeDocument();
  const window = createFakeWindow();

  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document,
    window,
    chrome: createFakeChrome(),
    logic: SelectionTranslatorContentLogic
  });

  ui.updateSelectionUi();

  assert.equal(document.documentElement.children.length, 1);
  const [host] = document.documentElement.children;
  assert.equal(host.shadowMode, "closed");
  assert.equal(host.shadowRoot, null);
  assert.equal(host.children.length, 0);
  assert.equal(ui.elements.button.textContent, "RO");
  assert.equal(ui.elements.button.hidden, false);
});

test("content UI close button hides a loading popup", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const document = new FakeDocument();
  const window = createFakeWindow();

  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document,
    window,
    chrome: createFakeChrome({ respond: false }),
    logic: SelectionTranslatorContentLogic
  });

  ui.updateSelectionUi();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));

  assert.equal(ui.elements.result.textContent, "Translating...");
  assert.equal(ui.elements.popup.hidden, false);

  ui.elements.closeButton.dispatchEvent(createFakeEvent("click", ui.elements.closeButton));

  assert.equal(ui.elements.popup.hidden, true);
});

test("content UI replaces loading text with runtime translation result", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const document = new FakeDocument();
  const window = createFakeWindow();

  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document,
    window,
    chrome: createFakeChrome(),
    logic: SelectionTranslatorContentLogic
  });

  ui.updateSelectionUi();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));

  ui.handleRuntimeMessage(
    {
      type: "SHOW_TRANSLATION_RESULT",
      originalText: "gains",
      result: {
        ok: true,
        translation: "câștiguri"
      }
    },
    {},
    () => {}
  );

  assert.equal(ui.elements.original.textContent, "gains");
  assert.equal(ui.elements.result.textContent, "câștiguri");
  assert.equal(ui.elements.result.dataset.state, "ok");
  assert.equal(ui.elements.popup.hidden, false);
});

test("content UI shows diagnostic error code for failed translations", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const document = new FakeDocument();
  const window = createFakeWindow();

  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document,
    window,
    chrome: createFakeChrome(),
    logic: SelectionTranslatorContentLogic
  });

  ui.updateSelectionUi();
  ui.handleRuntimeMessage(
    {
      type: "SHOW_TRANSLATION_RESULT",
      originalText: "predatory",
      result: {
        ok: false,
        errorCode: "NATIVE_HOST_TIMEOUT",
        message: "Translation timed out."
      }
    },
    {},
    () => {}
  );

  assert.equal(ui.elements.original.textContent, "predatory");
  assert.equal(ui.elements.result.textContent, "Translation timed out.");
  assert.equal(ui.elements.diagnostic.textContent, "Code: NATIVE_HOST_TIMEOUT");
  assert.equal(ui.elements.diagnostic.hidden, false);
});

test("content UI streams partial text over a port and enables copy when done", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));

  const port = chrome.ports[0];
  assert.equal(port.name, "translate-selection");
  assert.deepEqual(JSON.parse(JSON.stringify(port.posted)), [
    { type: "PREPARE_TRANSLATION", text: "gains" },
    { type: "TRANSLATE_SELECTION", text: "gains" }
  ]);

  port.emit({ type: "partial", text: "câști" });
  assert.equal(ui.elements.result.textContent, "câști");
  assert.equal(ui.elements.result.dataset.state, "streaming");
  assert.equal(ui.elements.copyButton.disabled, true);

  port.emit({ type: "result", result: { ok: true, translation: "câștiguri" } });
  assert.equal(ui.elements.result.textContent, "câștiguri");
  assert.equal(ui.elements.result.dataset.state, "ok");
  assert.equal(ui.elements.copyButton.disabled, false);
  assert.equal(port.disconnected, true);
});

test("showing the RO button opens a port and asks the worker to prepare", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  ui.updateSelectionUi();

  assert.equal(chrome.ports.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].posted)), [
    { type: "PREPARE_TRANSLATION", text: "gains" }
  ]);
  assert.equal(chrome.ports[0].disconnected, false);
});

test("hiding the RO button without a click closes the prepared port", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  ui.handleKeyUp({ key: "Escape", isTrusted: true });

  assert.equal(chrome.ports[0].disconnected, true);
});

test("the prepared port is replaced when the worker drops it before the click", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  chrome.ports[0].workerDisconnect();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));

  assert.equal(chrome.ports.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[1].posted)), [
    { type: "TRANSLATE_SELECTION", text: "gains" }
  ]);
});

test("selecting text after the extension was reloaded shows no button and throws nothing", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  // Chrome takes chrome.runtime away from the scripts of pages that stay open.
  chrome.runtime = undefined;
  ui.updateSelectionUi();

  // The button is only built the first time it is shown.
  assert.equal(ui.elements.button, undefined);
  assert.equal(chrome.ports.length, 0);
});

test("a button shown before the extension was reloaded hides instead of translating", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  assert.equal(ui.elements.button.hidden, false);
  chrome.runtime = undefined;
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));

  assert.equal(ui.elements.button.hidden, true);
  // No popup was opened, and the port from before the reload was closed.
  assert.equal(ui.elements.popup?.hidden ?? true, true);
  assert.equal(chrome.ports.length, 1);
  assert.equal(chrome.ports[0].disconnected, true);
});

test("closing the popup disconnects the streaming port", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));
  chrome.ports[0].emit({ type: "partial", text: "câști" });
  ui.elements.closeButton.dispatchEvent(createFakeEvent("click", ui.elements.closeButton));

  assert.equal(chrome.ports[0].disconnected, true);
  assert.equal(ui.elements.popup.hidden, true);

  chrome.ports[0].emit({ type: "result", result: { ok: true, translation: "late" } });
  assert.equal(ui.elements.popup.hidden, true);
});

test("a new translation closes the previous port", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));

  assert.equal(chrome.ports.length, 2);
  assert.equal(chrome.ports[0].disconnected, true);
  assert.equal(chrome.ports[1].disconnected, false);
});

test("content UI shows an error if the worker port drops mid-translation", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });

  ui.updateSelectionUi();
  ui.elements.button.dispatchEvent(createFakeEvent("click", ui.elements.button));
  chrome.ports[0].workerDisconnect();

  assert.equal(ui.elements.result.dataset.state, "error");
  assert.equal(ui.elements.diagnostic.textContent, "Code: NATIVE_HOST_UNAVAILABLE");
});

test("context menu progress messages show streaming text", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome: createFakeChrome(),
    logic: SelectionTranslatorContentLogic
  });

  ui.updateSelectionUi();
  ui.handleRuntimeMessage(
    { type: "SHOW_TRANSLATION_PROGRESS", originalText: "gains", text: "câști" },
    {},
    () => {}
  );

  assert.equal(ui.elements.result.textContent, "câști");
  assert.equal(ui.elements.result.dataset.state, "streaming");
  assert.equal(ui.elements.popup.hidden, false);
});

test("button sits clear of the selection and inside the viewport", async () => {
  const { ui, window } = await createPlacedUi();

  window.rect = fakeRect(500, 300, 60, 20);
  ui.updateSelectionUi();
  assert.ok(px(ui.elements.button.style.top) + 60 <= 300);

  window.rect = fakeRect(740, 10, 55, 20);
  ui.updateSelectionUi();
  assert.ok(px(ui.elements.button.style.left) + 68 <= 800);
  assert.ok(px(ui.elements.button.style.top) >= 30);
});

test("popup stays inside the viewport and flips above when there is no room below", async () => {
  const { ui, window } = await createPlacedUi();

  window.rect = fakeRect(700, 500, 60, 20);
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");

  assert.equal(px(ui.elements.popup.style.left), 800 - 400 - 8);
  assert.equal(px(ui.elements.popup.style.top), 500 - 8 - 200);
  assert.equal(ui.elements.button.hidden, true);
});

test("popup follows the selected text when the page scrolls", async () => {
  const { ui, window } = await createPlacedUi();

  window.rect = fakeRect(100, 200, 60, 20);
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  assert.equal(px(ui.elements.popup.style.top), 228);

  window.rect = fakeRect(100, -50, 60, 20);
  ui.handleScroll();
  assert.equal(px(ui.elements.popup.style.top), -22);
});

test("selecting text inside the popup keeps it open", async () => {
  const { ui, window } = await createPlacedUi();

  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  const mousedown = createFakeEvent("mousedown", ui.elements.result);
  ui.elements.result.dispatchEvent(mousedown);
  window.text = "";
  ui.updateSelectionUi();

  assert.equal(mousedown.defaultPrevented, false);
  assert.equal(ui.elements.popup.hidden, false);

  ui.handleDocumentMouseDown(createFakeEvent("mousedown", new FakeElement("p")));
  assert.equal(ui.elements.popup.hidden, true);
});

test("context menu shows loading and stays closed once dismissed", async () => {
  const { ui } = await createPlacedUi();
  const send = (message) => ui.handleRuntimeMessage(
    { originalText: "gains", requestId: "ctx-1", ...message },
    {},
    () => {}
  );

  send({ type: "SHOW_TRANSLATION_LOADING" });
  assert.equal(ui.elements.result.dataset.state, "loading");
  assert.equal(ui.elements.popup.hidden, false);

  ui.hidePopup();
  send({ type: "SHOW_TRANSLATION_PROGRESS", text: "câști" });
  send({ type: "SHOW_TRANSLATION_RESULT", result: { ok: true, translation: "câștiguri" } });
  assert.equal(ui.elements.popup.hidden, true);
});

test("save sends the word once the translation is finished", async () => {
  const { ui, window, chrome } = await createPlacedUi();
  const sent = [];
  chrome.runtime.sendMessage = (message, callback) => {
    if (message.type === "SAVE_WORD") {
      sent.push({ message, callback });
    }
  };
  window.location = { href: "https://example.com/a" };

  ui.updateSelectionUi();
  ui.showPopup("câști", false, { streaming: true });
  assert.equal(ui.elements.saveButton.disabled, true);

  ui.showPopup("câștiguri");
  assert.equal(ui.elements.saveButton.hidden, false);
  clickSave(ui);
  clickSave(ui);

  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].message)), {
    type: "SAVE_WORD",
    word: "gains",
    translation: "câștiguri",
    sentence: "",
    sentenceTranslation: "",
    url: "https://example.com/a",
    title: ""
  });

  sent[0].callback({ ok: true, status: "added" });
  assert.equal(ui.elements.saveButton.textContent, "Saved");
  assert.equal(ui.elements.saveButton.disabled, true);
});

test("the PDF reader saves words with the address of the PDF", async () => {
  const { ui, window, chrome, logic } = await createPlacedUi();
  const sent = [];
  chrome.runtime.sendMessage = (message) => sent.push(message);
  window.location = { href: "chrome-extension://abc/reader.html" };

  for (const address of ["https://example.com/a.pdf", ""]) {
    logic.pageAddress = address;
    ui.updateSelectionUi();
    ui.showPopup("câștiguri");
    clickSave(ui);
    assert.equal(sent.filter(({ type }) => type === "SAVE_WORD").at(-1).url, address);
    ui.hidePopup();
  }
});

test("over Chrome's PDF viewer the popup offers the PDF reader", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  for (const [contentType, count] of [["application/pdf", 1], ["text/html", 0]]) {
    const document = new FakeDocument();
    document.contentType = contentType;
    const chrome = createFakeChrome();
    const sent = [];
    chrome.runtime.sendMessage = (message) => sent.push(message);
    const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
      document, window: createFakeWindow(), chrome, logic: SelectionTranslatorContentLogic
    });
    ui.updateSelectionUi();
    ui.showPopup("câștiguri");
    const button = findElement(ui.elements.popup, '[data-action="open-reader"]');
    assert.equal(button ? 1 : 0, count);
    if (button) {
      button.dispatchEvent(createFakeEvent("click", button));
      assert.equal(sent.at(-1).type, "OPEN_PDF");
    }
  }
});

test("a word translated in its sentence shows and saves that sentence", async () => {
  const { ui, window, chrome } = await createPlacedUi();
  const saved = [];
  chrome.runtime.sendMessage = (message) => {
    if (message.type === "SAVE_WORD") {
      saved.push(message);
    }
  };
  ui.setTargetLanguage("de");
  ui.updateSelectionUi();
  assert.equal(ui.elements.button.textContent, "DE");
  assert.equal(ui.elements.button.title, "Translate to German");

  ui.handleRuntimeMessage({
    type: "SHOW_TRANSLATION_RESULT",
    originalText: "gains",
    result: {
      ok: true,
      translation: "Gewinne",
      sentence: { text: "Die Gewinne waren klein.", parts: [{ start: 4, end: 11 }] }
    }
  });
  const [before, mark, after] = ui.elements.sentence.children;
  assert.deepEqual([before, mark.tagName, mark.textContent, after],
    ["Die ", "MARK", "Gewinne", " waren klein."]);
  assert.equal(ui.elements.sentenceBox.hidden, false);
  clickSave(ui);
  assert.equal(saved[0].translation, "Gewinne");
  assert.equal(saved[0].sentenceTranslation, "Die Gewinne waren klein.");

  window.text = "other";
  ui.showPopup("andere");
  assert.equal(ui.elements.sentenceBox.hidden, true);
});

test("the first download of a language shows its progress", async () => {
  const { ui } = await createPlacedUi();
  ui.updateSelectionUi();
  ui.handleRuntimeMessage({
    type: "SHOW_TRANSLATION_DOWNLOAD", originalText: "gains", loaded: 3_400_000, total: 14_500_000
  });
  assert.match(ui.elements.result.textContent, /Romanian ready.* 3 of 15 MB/);
  assert.equal(ui.elements.copyButton.disabled, true);
});

test("a failed save can be retried and a late reply is ignored", async () => {
  const { ui, chrome } = await createPlacedUi();
  const callbacks = [];
  chrome.runtime.sendMessage = () => {
    throw new Error("Extension context invalidated.");
  };
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  clickSave(ui);
  assert.equal(ui.elements.saveButton.textContent, "Retry save");
  assert.equal(ui.elements.saveButton.disabled, false);

  chrome.runtime.sendMessage = (_message, callback) => callbacks.push(callback);
  clickSave(ui);
  ui.showPopup("alt text");
  callbacks[0]({ ok: true, status: "added" });
  assert.equal(ui.elements.saveButton.textContent, "Save");
});

test("the popup says a word is already saved before the translation arrives", async () => {
  const { ui, chrome } = await createPlacedUi();
  const lookups = [];
  chrome.runtime.sendMessage = (message, callback) => lookups.push({ message, callback });

  ui.updateSelectionUi();
  ui.showPopup("Translating...", false, { loading: true });
  ui.showPopup("câști", false, { streaming: true });
  assert.equal(lookups.length, 1);
  assert.equal(lookups[0].message.type, "FIND_WORD");
  assert.equal(ui.elements.savedNote.hidden, true);

  lookups[0].callback({
    ok: true,
    saved: { translation: "câștiguri", due: "Due in 3 days", hasSentence: false }
  });
  assert.equal(ui.elements.savedNote.hidden, false);
  assert.equal(ui.elements.savedNote.textContent, "Already saved · câștiguri · Due in 3 days");

  // No sentence was found around this selection, so there is nothing to add.
  ui.showPopup("câștiguri");
  assert.equal(ui.elements.saveButton.textContent, "Already saved");
  assert.equal(ui.elements.saveButton.disabled, true);
});

test("another form of a saved word can be added or saved separately", async () => {
  const { ui, chrome } = await createPlacedUi();
  const saves = [];
  chrome.runtime.sendMessage = (message, callback) => {
    if (message.type === "SAVE_WORD") {
      saves.push({ message, callback });
      return;
    }
    callback({
      ok: true,
      saved: { id: "w1", word: "gain", exact: false, translation: "câștig", due: "New", hasSentence: false }
    });
  };

  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  assert.equal(ui.elements.savedNote.textContent, "Already saved as gain · câștig · New");
  assert.equal(ui.elements.saveNewButton.hidden, false);

  ui.elements.saveNewButton.dispatchEvent(createFakeEvent("click", ui.elements.saveNewButton));
  assert.equal(saves[0].message.wordId, undefined);
  saves[0].callback({ ok: true, status: "added" });
  assert.equal(ui.elements.saveNewButton.textContent, "Saved");
});

test("a late lookup does not mark a reopened popup", async () => {
  const { ui, window, chrome } = await createPlacedUi();
  const lookups = [];
  chrome.runtime.sendMessage = (_message, callback) => lookups.push(callback);

  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  ui.hidePopup();
  window.text = "former";
  ui.updateSelectionUi();
  ui.showPopup("fost");
  lookups[0]({ ok: true, saved: { translation: "câștiguri", due: "New", hasSentence: true } });

  assert.equal(ui.elements.savedNote.hidden, true);
  assert.equal(ui.elements.saveButton.textContent, "Save");
});

test("save is hidden for long selections", async () => {
  const { ui, window } = await createPlacedUi();
  window.text = "this selection has far too many words";
  ui.updateSelectionUi();
  ui.showPopup("traducere");
  assert.equal(ui.elements.saveButton.hidden, true);
});

test("clicks made by page scripts do nothing", async () => {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const chrome = createFakeStreamingChrome();
  const messages = [];
  chrome.runtime.sendMessage = (message) => messages.push(message.type);
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document: new FakeDocument(),
    window: createFakeWindow(),
    chrome,
    logic: SelectionTranslatorContentLogic
  });
  const scriptClick = (element) =>
    element.dispatchEvent(createFakeEvent("click", element, { isTrusted: false }));
  const sent = () => chrome.ports.flatMap((port) => port.posted.map(({ type }) => type));

  ui.updateSelectionUi();
  scriptClick(ui.elements.button);
  assert.equal(ui.elements.popup, undefined);
  assert.deepEqual(sent(), ["PREPARE_TRANSLATION"]);

  ui.showPopup("câștiguri");
  scriptClick(ui.elements.saveButton);
  scriptClick(ui.elements.closeButton);
  assert.equal(ui.elements.popup.hidden, false);
  assert.deepEqual(messages, ["FIND_WORD"]);
});

test("popup text stays out of the page's reach until the user presses on it", async () => {
  const { ui } = await createPlacedUi();
  const { showPopup, elements } = ui;
  const locked = () => [elements.original, elements.savedNote, elements.result]
    .map((element) => element.inert);
  const press = (target, options) =>
    target.dispatchEvent(createFakeEvent("pointerdown", target, options));

  ui.updateSelectionUi();
  showPopup("câștiguri");
  assert.deepEqual(locked(), [true, true, true]);
  press(elements.result, { isTrusted: false });
  press(elements.copyButton);
  assert.deepEqual(locked(), [true, true, true]);

  press(elements.result);
  assert.deepEqual(locked(), [false, false, false]);
  showPopup("Translating...", false, { loading: true });
  assert.deepEqual(locked(), [true, true, true]);
});

test("a selection made by a page script does not bring up the button", async () => {
  const { ui, window } = await createPlacedUi();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  window.navigator = { userActivation: { isActive: false } };
  const target = new FakeElement("p");

  ui.handleSelectionEvent(createFakeEvent("selectionchange", target));
  ui.handleSelectionEvent(createFakeEvent("mouseup", target, { isTrusted: false }));
  ui.handleKeyUp(createFakeEvent("keyup", target, { isTrusted: false }));
  await settle();
  assert.equal(ui.elements.button, undefined);

  ui.handleSelectionEvent(createFakeEvent("mouseup", target));
  await settle();
  assert.equal(ui.elements.button.hidden, false);

  // The button still goes away when the selection is cleared later on.
  window.text = "";
  ui.handleSelectionEvent(createFakeEvent("selectionchange", target));
  await settle();
  assert.equal(ui.elements.button.hidden, true);
});

test("selecting shows the button while the user is still dragging", async () => {
  const { ui, window } = await createPlacedUi();
  window.navigator = { userActivation: { isActive: true } };
  ui.handleSelectionEvent(createFakeEvent("selectionchange", new FakeElement("p")));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(ui.elements.button.hidden, false);
});

test("a word of a video caption opens the popup with its sentence", async () => {
  const { ui, window, chrome } = await createPlacedUi();
  const { showWord, elements } = ui;
  const closed = [];
  const requests = [];
  chrome.runtime.sendMessage = (message) => requests.push(message);
  const word = (text, start) => ({
    text,
    sentence: "She walked along the bank.",
    start,
    anchor: { getBoundingClientRect: () => fakeRect(100, 400, 60, 40) },
    onClose: () => closed.push(text)
  });
  // Whatever the page has selected plays no part.
  window.text = "";

  showWord(word("bank", 21));
  assert.equal(elements.original.textContent, "bank");
  assert.equal(px(elements.popup.style.top), 400 - 8 - 200);
  const request = requests.find(({ type }) => type === "TRANSLATE_SELECTION");
  assert.deepEqual([request.text, request.sentence, request.start], ["bank", "She walked along the bank.", 21]);
  ui.updateSelectionUi();
  assert.equal(elements.popup.hidden, false);

  showWord(word("along", 11));
  assert.equal(elements.original.textContent, "along");
  assert.deepEqual(closed, []);

  ui.handleKeyUp({ ...createFakeEvent("keyup", new FakeElement("p")), key: "Escape" });
  assert.equal(elements.popup.hidden, true);
  assert.deepEqual(closed, ["along"]);
  ui.hidePopup();
  assert.deepEqual(closed, ["along"]);
});

test("the popup moves into a full-screen player and back", async () => {
  const { ui, document } = await createPlacedUi();
  const calls = [];
  const player = new FakeElement("div");
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  const [host] = document.documentElement.children;
  host.showPopover = () => calls.push("popover");
  ui.elements.dialog.showModal = () => calls.push("dialog");

  document.fullscreenElement = player;
  ui.handleFullscreenChange();
  assert.equal(host.parentNode, player);
  assert.deepEqual(calls, ["popover"]);

  // A full-screen video cannot hold the popup.
  document.fullscreenElement = Object.assign(new FakeElement("video"), { nodeName: "VIDEO" });
  ui.handleFullscreenChange();
  assert.equal(host.parentNode, document.documentElement);
  assert.deepEqual(calls, ["popover", "popover", "dialog"]);

  document.fullscreenElement = null;
  ui.handleFullscreenChange();
  assert.equal(host.parentNode, document.documentElement);
});

test("the button comes back after the page removed it", async () => {
  const { ui, document } = await createPlacedUi();
  ui.updateSelectionUi();
  const [host] = document.documentElement.children;
  const shown = host.shownPopovers;
  host.remove();
  ui.updateSelectionUi();
  assert.equal(host.parentNode, document.documentElement);
  assert.ok(host.shownPopovers > shown);
});

test("the button moves into the modal dialog that holds the selection", async () => {
  const { ui, window, document } = await createPlacedUi();
  // Still visible from an earlier selection when the dialog opens.
  ui.updateSelectionUi();
  const dialog = Object.assign(new FakeElement("dialog"), { nodeName: "DIALOG", matches: () => true });
  document.documentElement.append(dialog);
  const getSelection = window.getSelection;
  window.getSelection = () => ({ ...getSelection(), anchorNode: { parentNode: dialog } });
  ui.updateSelectionUi();
  assert.equal(dialog.children[0].id, "selection-translator-root");
});

test("copy works without the clipboard interface and hides the text from the page", async () => {
  const { ui, window, document } = await createPlacedUi();
  const copied = [];
  let listener;
  let stopped = false;
  window.navigator = {};
  window.addEventListener = (_type, handler) => { listener = handler; };
  window.removeEventListener = () => { listener = null; };
  document.execCommand = () => listener?.({
    preventDefault() {},
    stopImmediatePropagation: () => { stopped = true; },
    clipboardData: { setData: (type, text) => copied.push([type, text]) }
  });
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  const press = async () => {
    ui.elements.copyButton.dispatchEvent(createFakeEvent("click", ui.elements.copyButton));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  await press();
  assert.deepEqual(copied, [["text/plain", "câștiguri"]]);
  assert.equal(stopped, true);
  assert.equal(ui.elements.copyButton.textContent, "Copied");

  document.execCommand = () => false;
  await press();
  assert.equal(ui.elements.copyButton.textContent, "Could not copy");
});

test("invisible break marks are left out of selected text", async () => {
  const { SelectionTranslatorContentLogic: logic } = await loadUi();
  assert.equal(logic.normalizeSelectedText(" gov\u00adern\u200bment  office "), "government office");
  assert.equal(logic.locateSentence("The gov\u00aderned ", "bank", " fell.").sentence, "The governed bank fell.");
});

test("a long press shows the button below the selection, a page script does not", async () => {
  const { ui, window } = await createPhoneUi();
  const select = () => ui.handleSelectionEvent({ type: "selectionchange", isTrusted: true });
  select();
  await wait(300);
  assert.equal(ui.elements.button, undefined);

  ui.handlePointerDown({ isTrusted: false, pointerType: "touch" });
  select();
  await wait(300);
  assert.equal(ui.elements.button, undefined);

  ui.handlePointerDown({ isTrusted: true, pointerType: "touch" });
  select();
  assert.equal(ui.elements.button, undefined);
  await wait(300);
  assert.equal(ui.elements.button.hidden, false);
  assert.ok(parseFloat(ui.elements.button.style.top) > window.rect.bottom + 20);
});

test("on a phone the popup is a sheet away from the selection", async () => {
  const { ui, window } = await createPhoneUi();
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  const { popup } = ui.elements;
  assert.equal(popup.dataset.sheet, "bottom");
  assert.deepEqual([popup.style.left, popup.style.top, popup.style.width], ["0px", "600px", "390px"]);

  ui.hidePopup();
  window.rect = fakeRect(100, 700, 60, 20);
  ui.showPopup("câștiguri");
  assert.equal(popup.dataset.sheet, "top");
  assert.equal(popup.style.top, "0px");
});

test("the UI keeps its size on a zoomed page", async () => {
  const { ui, window } = await createPhoneUi();
  Object.assign(window.visualViewport, { offsetLeft: 50, offsetTop: 100, width: 195, height: 400, scale: 2 });
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  const { style } = ui.elements.popup;
  assert.equal(style.transform, "scale(0.5)");
  assert.deepEqual([style.left, style.width], ["50px", "390px"]);
});

test("a tap next to the popup closes it, a tap in it does not", async () => {
  const { ui, document } = await createPhoneUi();
  ui.updateSelectionUi();
  ui.showPopup("câștiguri");
  const tap = (target, isTrusted = true) => ui.handlePointerUp({
    ...createFakeEvent("pointerup", target, { isTrusted }),
    pointerType: "touch"
  });
  const [host] = document.documentElement.children;
  tap(host);
  tap(document.documentElement, false);
  assert.equal(ui.elements.popup.hidden, false);
  tap(document.documentElement);
  assert.equal(ui.elements.popup.hidden, true);
});

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function createPhoneUi() {
  const placed = await createPlacedUi();
  const { window } = placed;
  window.top = window;
  window.matchMedia = () => ({ matches: true });
  window.visualViewport = { offsetLeft: 0, offsetTop: 0, width: 390, height: 800, scale: 1 };
  return placed;
}

function clickSave(ui) {
  ui.elements.saveButton.dispatchEvent(createFakeEvent("click", ui.elements.saveButton));
}

// An 800x600 viewport with a 400x200 popup.
async function createPlacedUi() {
  const { SelectionTranslatorContentLogic, SelectionTranslatorContentUi } = await loadUi();
  const window = {
    innerWidth: 800,
    innerHeight: 600,
    text: "gains",
    rect: fakeRect(100, 200, 60, 20),
    setTimeout,
    clearTimeout,
    requestAnimationFrame(callback) {
      callback();
      return null;
    },
    getSelection: () => ({
      rangeCount: 1,
      toString: () => window.text,
      getRangeAt: () => ({ getBoundingClientRect: () => window.rect })
    })
  };
  const document = new FakeDocument();
  const createElement = document.createElement;
  document.createElement = (tagName) => {
    const element = createElement(tagName);
    if (tagName === "section") {
      element.getBoundingClientRect = () => ({ width: 400, height: 200 });
    }
    return element;
  };
  const chrome = createFakeChrome();
  const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
    document,
    window,
    chrome,
    logic: SelectionTranslatorContentLogic,
    translateTimeoutMs: 200
  });
  return { ui, window, document, chrome, logic: SelectionTranslatorContentLogic };
}

function fakeRect(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function px(value) {
  return Number.parseFloat(value);
}

function createFakeStreamingChrome() {
  const ports = [];
  return {
    ports,
    runtime: {
      id: "extension",
      lastError: null,
      sendMessage() {
        throw new Error("streaming UI should use a port");
      },
      connect({ name }) {
        const messageListeners = [];
        const disconnectListeners = [];
        const port = {
          name,
          posted: [],
          disconnected: false,
          onMessage: { addListener: (fn) => messageListeners.push(fn) },
          onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
          postMessage(message) {
            port.posted.push(message);
          },
          disconnect() {
            port.disconnected = true;
          },
          emit(message) {
            messageListeners.forEach((fn) => fn(message));
          },
          workerDisconnect() {
            disconnectListeners.forEach((fn) => fn());
          }
        };
        ports.push(port);
        return port;
      }
    }
  };
}

function createFakeWindow() {
  return {
    scrollX: 0,
    scrollY: 0,
    setTimeout,
    clearTimeout,
    getSelection() {
      return {
        rangeCount: 1,
        toString() {
          return "gains";
        },
        getRangeAt() {
          return {
            getBoundingClientRect() {
              return {
                left: 100,
                right: 160,
                top: 50,
                bottom: 70,
                width: 60,
                height: 20
              };
            }
          };
        }
      };
    }
  };
}

function createFakeChrome({ respond = true } = {}) {
  return {
    runtime: {
      id: "extension",
      lastError: null,
      sendMessage(_message, callback) {
        if (respond) {
          callback({ ok: true, translation: "câștiguri" });
        }
      }
    }
  };
}

// A person's input. Events made by page scripts have isTrusted false.
function createFakeEvent(type, target, { isTrusted = true } = {}) {
  return {
    type,
    target,
    isTrusted,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    composedPath() {
      const path = [];
      let node = target;
      while (node) {
        path.push(node);
        node = node.parentNode;
      }
      return path;
    }
  };
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement("html");
  }

  createElement(tagName) {
    return new FakeElement(tagName);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.dataset = {};
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.className = "";
    this.textContent = "";
    this.title = "";
    this.type = "";
    this.id = "";
  }

  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }

  append(...children) {
    for (const child of children) {
      if (typeof child !== "string") {
        child.remove();
        child.parentNode = this;
      }
      this.children.push(child);
    }
  }

  remove() {
    this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }

  get isConnected() {
    return this.tagName === "HTML" || Boolean(this.parentNode?.isConnected);
  }

  hidePopover() {}

  showPopover() {
    this.shownPopovers = (this.shownPopovers || 0) + 1;
  }

  attachShadow({ mode }) {
    const root = new FakeElement("#shadow-root");
    root.host = this;
    root.parentNode = this;
    this.shadowMode = mode;
    this.shadowRoot = mode === "open" ? root : null;
    return root;
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  dispatchEvent(event) {
    event.target ||= this;
    let node = this;
    while (node) {
      for (const handler of node.listeners.get(event.type) || []) {
        handler(event);
      }
      if (event.propagationStopped) {
        return;
      }
      node = node.parentNode;
    }
  }

  querySelector(selector) {
    return findElement(this, selector);
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (matchesSelector(node, selector)) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }
}

function findElement(root, selector) {
  for (const child of root.children || []) {
    if (matchesSelector(child, selector)) {
      return child;
    }
    const nested = findElement(child, selector);
    if (nested) {
      return nested;
    }
  }
  return null;
}

function matchesSelector(element, selector) {
  if (selector.startsWith(".")) {
    return String(element.className)
      .split(/\s+/)
      .includes(selector.slice(1));
  }

  const dataActionMatch = selector.match(/^\[data-action="([^"]+)"\]$/);
  if (dataActionMatch) {
    return element.dataset.action === dataActionMatch[1];
  }

  if (selector === "[data-action]") {
    return Boolean(element.dataset.action);
  }

  return false;
}
