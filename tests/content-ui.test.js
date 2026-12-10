import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

async function loadUi() {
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
    clearTimeout
  });
  context.globalThis = context;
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
  assert.ok(document.documentElement.children[0].shadowRoot);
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
  ui.handleKeyUp({ key: "Escape" });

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
    url: "https://example.com/a",
    title: ""
  });

  sent[0].callback({ ok: true, status: "added" });
  assert.equal(ui.elements.saveButton.textContent, "Saved");
  assert.equal(ui.elements.saveButton.disabled, true);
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
  return { ui, window, chrome };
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
      lastError: null,
      sendMessage(_message, callback) {
        if (respond) {
          callback({ ok: true, translation: "câștiguri" });
        }
      }
    }
  };
}

function createFakeEvent(type, target) {
  return {
    type,
    target,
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

  append(...children) {
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
  }

  attachShadow() {
    this.shadowRoot = new FakeElement("#shadow-root");
    this.shadowRoot.host = this;
    this.shadowRoot.parentNode = this;
    return this.shadowRoot;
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
