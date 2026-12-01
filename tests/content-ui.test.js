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
  assert.deepEqual(JSON.parse(JSON.stringify(port.posted[0])), {
    type: "TRANSLATE_SELECTION",
    text: "gains"
  });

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
