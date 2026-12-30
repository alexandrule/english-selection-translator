// The extension's button and popup in a transparent WebView of the app: over a
// page in the reader (#reader), or over another app with the text selected
// there (#sheet). The page below, see page_ui.js, cannot reach this one.
import { HINTS, findTappedWord, getHint } from "./overlay_logic.js";
import { t } from "../page_text.js";
import { readProposal } from "./proposal.js";

const { android, SelectionTranslatorContentUi } = globalThis;
const logic = globalThis.SelectionTranslatorContentLogic;
const PHONE_WIDTH = 600;
const WIDE_POPUP = 720;

const NOTHING = readProposal("");
let proposal = NOTHING;
let pageUrl = "";
let lastWordId = 0;

// Stands in for the selection of the page.
const range = {
  getBoundingClientRect: () => proposal.rect || new DOMRect()
};
const selection = {
  rangeCount: 1,
  anchorNode: null,
  getRangeAt: () => range,
  toString: () => proposal.text
};

const view = {
  getSelection: () => selection,
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: (...args) => clearTimeout(...args),
  requestAnimationFrame: (callback) => requestAnimationFrame(callback),
  addEventListener: (...args) => addEventListener(...args),
  removeEventListener: (...args) => removeEventListener(...args),
  matchMedia: (query) => matchMedia(query),
  navigator,
  visualViewport,
  get innerWidth() {
    return innerWidth;
  },
  get innerHeight() {
    return innerHeight;
  }
};
view.top = view;

const ui = SelectionTranslatorContentUi.createSelectionTranslatorUi({
  document,
  window: view,
  chrome: globalThis.chrome,
  logic: {
    ...logic,
    findSentence: () => ({ sentence: proposal.sentence, start: proposal.start }),
    // Saved with the word: the address the app knows, not one the page tells.
    get pageAddress() {
      return pageUrl;
    }
  }
});
// People use this one with a finger.
ui.handlePointerDown({ isTrusted: true, pointerType: "touch" });

let { targetLang } = await chrome.storage.sync.get("targetLang");
setLanguage();
chrome.storage.onChanged.addListener((changes) => {
  if (changes.targetLang) {
    targetLang = changes.targetLang.newValue;
    setLanguage();
    document.getElementById("setup").hidden = true;
  }
});

styleForApp(ui.getRoot());
watchTouchArea(ui.getRoot());

globalThis.overlay = {
  // The page's answer, its address, and whether somebody just touched it.
  update(json, url, isTouched) {
    const next = readProposal(json);
    const changed = next.text !== proposal.text;
    proposal = next;
    pageUrl = url;
    document.title = next.title || t("Translation");
    if (!targetLang) {
      if (next.text) {
        showSetup();
      }
      return;
    }
    if (next.kind === "word") {
      // Opens the popup by itself, so only for a tap.
      if (isTouched) {
        openWord(next);
      }
    } else if (changed && (next.text || !isPopupOpen())) {
      // Without a selection the popup stays: some phones drop the selection as
      // soon as another part of the screen is touched.
      ui.scheduleSelectionCheck();
    } else {
      ui.handleResize();
    }
  },

  // Outside the popup.
  pageTapped() {
    ui.handlePointerUp({ isTrusted: true, pointerType: "touch", target: null });
  },

  pageChanged() {
    lastWordId = 0;
    proposal = NOTHING;
    ui.hideUi();
  },

  // The back button closes the popup first. True when there was one.
  close() {
    const wasOpen = isPopupOpen();
    ui.hideUi();
    return wasOpen;
  }
};

document.getElementById("setup-open").addEventListener("click", () => android.openApp());
document.getElementById("setup-close").addEventListener("click", () => {
  document.getElementById("setup").hidden = true;
  android.close();
});

if (location.hash === "#sheet") {
  if (targetLang) {
    showSharedText(logic.normalizeSelectedText(android.getText()));
  } else {
    showSetup();
  }
}

function setLanguage() {
  ui.setTargetLanguage(targetLang);
  ui.setMenuLanguage({ targetLang, uiLanguage: chrome.i18n.getUILanguage() });
}

function openWord(word) {
  // The page may still tell about a word whose popup was just closed.
  if (word.id <= lastWordId) {
    return;
  }
  lastWordId = word.id;
  ui.showWord({
    text: logic.normalizeSelectedText(word.text),
    sentence: word.sentence,
    start: word.start,
    anchor: range,
    onClose: () => android.wordClosed(word.id)
  });
}

// Text from another app comes without the sentence around it. With a whole
// sentence selected, a tap on one of its words translates that in its sentence.
function showSharedText(text) {
  const show = (word) => ui.showWord({
    ...word,
    anchor: { getBoundingClientRect: getSheetPlace },
    onClose: () => android.close()
  });
  const showWhole = () => {
    show({ text, sentence: "", start: 0 });
    const hint = getHint(text, logic);
    ui.elements.original.classList.toggle("app-words", hint === HINTS.tap);
    showHint(t(hint));
  };
  const showTapped = ({ clientX, clientY }) => {
    const { original } = ui.elements;
    const word = original.matches(".app-words") &&
      findTappedWord(original.firstChild, clientX, clientY, globalThis.SelectionTranslatorVideo);
    if (word) {
      const end = word.index + word.word.length;
      show({ text: word.word, ...logic.locateSentence(text.slice(0, word.index), word.word, text.slice(end)) });
      original.classList.remove("app-words");
      showHint(createElement("button", t("Show the whole text"), { type: "button", onclick: showWhole }));
    }
  };
  showWhole();
  ui.elements.original.parentNode.addEventListener("click", showTapped);
}

// On a phone the popup is at the bottom anyway; on a tablet it gets a place there.
function getSheetPlace() {
  return innerWidth < PHONE_WIDTH
    ? new DOMRect()
    : new DOMRect(Math.max(0, (innerWidth - WIDE_POPUP) / 2), innerHeight - 40, 1, 1);
}

function showHint(content) {
  const { popup } = ui.elements;
  popup.querySelector(".app-hint")?.remove();
  if (content) {
    const hint = createElement("div", "", { className: "app-hint" });
    hint.append(content);
    popup.lastElementChild.before(hint);
    ui.handleResize();
  }
}

function createElement(name, text, properties) {
  return Object.assign(document.createElement(name), { textContent: text, ...properties });
}

function showSetup() {
  document.getElementById("setup").hidden = false;
}

function isPopupOpen() {
  return Boolean(ui.elements.popup && !ui.elements.popup.hidden);
}

// Touches outside these places belong to the page or the app below.
function watchTouchArea(root) {
  let frame = null;
  const report = () => {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      const { button, popup } = ui.elements;
      const places = [button, popup, document.getElementById("setup")]
        .filter((element) => element && !element.hidden)
        .map((element) => element.getBoundingClientRect())
        .map(({ left, top, right, bottom }) =>
          [left, top, right, bottom].map((value) => Math.round(value * devicePixelRatio)));
      android?.setTouchArea(JSON.stringify(places), isPopupOpen());
    });
  };
  for (const node of [root, document.body]) {
    new MutationObserver(report).observe(node, {
      attributes: true, characterData: true, childList: true, subtree: true
    });
  }
  addEventListener("resize", report);
  report();
}

function styleForApp(root) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    .app-hint {
      flex: none;
      padding: 0 16px 14px;
      color: #475569;
      font-size: 15px;
      line-height: 1.4;
    }

    .app-hint button {
      min-height: 44px;
      padding: 0;
      border: 0;
      background: none;
      color: #0f766e;
      font: inherit;
      text-decoration: underline;
    }

    @media (min-width: ${PHONE_WIDTH}px) {
      .app-hint {
        padding: 0 24px 20px;
      }
    }

    .app-words {
      cursor: pointer;
    }

    @media (prefers-color-scheme: dark) {
      .selection-translator-popup {
        color-scheme: dark;
        border-color: #334155;
        background: #0f172a;
        color: #e2e8f0;
      }

      .selection-translator-popup .selection-translator-original,
      .selection-translator-popup .selection-translator-original-box,
      .selection-translator-popup .selection-translator-actions {
        border-color: #334155;
        background: #1e293b;
        color: #cbd5e1;
      }

      .selection-translator-popup .selection-translator-result,
      .selection-translator-popup .selection-translator-result-box {
        color: #f1f5f9;
      }

      .selection-translator-popup .selection-translator-result[data-state="error"] {
        color: #fca5a5;
      }

      .selection-translator-popup .selection-translator-sentence,
      .selection-translator-popup .selection-translator-diagnostic,
      .app-hint {
        color: #cbd5e1;
      }

      .selection-translator-popup .selection-translator-saved {
        border-color: #134e4a;
        background: #134e4a;
        color: #ccfbf1;
      }

      .selection-translator-popup .selection-translator-actions button {
        border-color: #475569;
        background: #0f172a;
        color: #f1f5f9;
      }

      .selection-translator-popup .selection-translator-sentence mark {
        background: #134e4a;
        color: #ccfbf1;
      }

      .app-hint button {
        color: #5eead4;
      }
    }
  `);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}
