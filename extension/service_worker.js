import "./messages/all.js";
import {
  CONTEXT_MENU_ID,
  createContextMenuProperties,
  createNativeSession,
  explainWordWithNativeHost,
  getProgress,
  prepareSelectionTranslation,
  runBridgeDiagnostic,
  translateContextMenuSelection,
  translateSelectionLocally,
  translateSelectionStreaming,
  translateSelectionWithNativeHost
} from "./service_logic.js";

import { createEngine } from "./engine/engine.js";
import { createDatabaseCaches } from "./engine/database_cache.js";
import { createBackgroundEngine, createEngineClient } from "./engine/engine_port.js";
import { guessLanguage } from "./engine/languages.js";
import { createModelStore } from "./engine/model_store.js";
import { formatDue } from "./learn_logic.js";
import { getReaderPath, looksLikePdf } from "./pdf_source.js";
import { isSafariBuild } from "./platform.js";
import { DEFAULT_SETTINGS, getProviderOptions } from "./settings.js";
import { createTranslationCache } from "./translation_cache.js";
import { createVocabularyStore } from "./vocabulary_store.js";

const { setLanguage, t } = globalThis.SelectionTranslatorMessages;

export const TRANSLATE_PORT_NAME = "translate-selection";

const translationCache = createTranslationCache({
  storage: {
    get: (key) => chrome.storage.local.get(key),
    set: (items) => chrome.storage.local.set(items),
    remove: (key) => chrome.storage.local.remove(key)
  }
});

const vocabulary = createVocabularyStore();
const engine = chrome.offscreen ? createEngineClient() : createBackgroundEngine(createOwnEngine());

const LEARN_PAGE = "learn.html";
const DUE_ALARM = "words-due";
let badgeUpdate = Promise.resolve();
// Resolves once the texts are in the language of the menus.
let menuLanguage = readMenuLanguage();

installContextMenu();

chrome.runtime.onInstalled.addListener(async (details) => {
  await chooseFirstSettings(details);
  installContextMenu();
});
chrome.runtime.onStartup?.addListener(installContextMenu);

// Runs whenever the worker starts, including browser startup.
updateBadge();
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === DUE_ALARM) {
    updateBadge();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes.targetLang || changes.menuLang)) {
    menuLanguage = readMenuLanguage();
    installContextMenu();
    updateBadge();
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (await showsPdf(tab)) {
    openReader(tab.url, tab);
  } else if (isSafariBuild() && !await isLanguageReady()) {
    // There the extension is allowed in the settings first, and the page that
    // opened then may be long gone.
    await chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  } else {
    openLearnPage();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "PING_TRANSLATOR_WORKER") {
    sendResponse({
      ok: true,
      worker: "alive",
      version: chrome.runtime.getManifest?.().version || "unknown",
      at: new Date().toISOString()
    });
    return false;
  }

  if (message?.type === "PDF_SHOWN") {
    // For this tab only; both go away when it shows another page.
    chrome.action.setBadgeText({ tabId: sender.tab.id, text: "PDF" });
    menuLanguage.then(() => chrome.action.setTitle({
      tabId: sender.tab.id,
      title: t("Open this PDF in the reader to translate it")
    }));
    return false;
  }

  if (message?.type === "OPEN_PDF") {
    // A PDF inside another page opens next to that page.
    openReader(sender.url, sender.frameId === 0 ? sender.tab : null);
    return false;
  }

  if (message?.type === "SAVE_WORD") {
    getTargetLang()
      .then((lang) => vocabulary.save({ ...message, lang }))
      .then(({ status, word, context }) => {
        sendResponse({ ok: true, status });
        updateBadge();
        if (status !== "unchanged") {
          explainAfterSave(word, context);
        }
      })
      .catch((error) => {
        console.error("[Selection Translator] could not save word", error);
        sendResponse({ ok: false, errorCode: error?.code || "SAVE_FAILED" });
      });
    return true;
  }

  if (message?.type === "EXPLAIN_WORD") {
    vocabulary.get(message.id)
      .then((word) => explainWord(word, message.context))
      .then(sendResponse)
      .catch((error) => {
        console.error("[Selection Translator] could not get word details", error);
        sendResponse({ ok: false, errorCode: error?.code || "EXPLAIN_FAILED", message: error?.message });
      });
    return true;
  }

  if (message?.type === "FIND_WORD") {
    menuLanguage
      .then(getTargetLang)
      .then((lang) => vocabulary.find({ ...message, lang }))
      .then((found) => sendResponse({
        ok: true,
        saved: found && {
          id: found.word.id,
          word: found.word.word,
          exact: found.exact,
          translation: found.word.translation,
          due: formatDue(found.word, Date.now()),
          hasSentence: found.hasSentence
        }
      }))
      .catch((error) => {
        console.error("[Selection Translator] could not look up word", error);
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message?.type === "VOCABULARY_CHANGED") {
    updateBadge();
    return false;
  }

  if (message?.type === "CLEAR_TRANSLATION_CACHE") {
    translationCache.clear()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === "GET_TRANSLATION_CACHE_SIZE") {
    translationCache.size()
      .then((size) => sendResponse({ ok: true, size }))
      .catch(() => sendResponse({ ok: false, size: 0 }));
    return true;
  }

  if (message?.type === "RUN_BRIDGE_DIAGNOSTIC") {
    runDiagnostic(message)
      .then(sendResponse)
      .catch((error) => {
        console.error("[Selection Translator] diagnostic failed", error);
        sendResponse({
          ok: false,
          provider: message.provider || "local",
          elapsedMs: 0,
          errorCode: "SERVICE_WORKER_ERROR",
          message: "Translator worker failed."
        });
      });
    return true;
  }

  if (message?.type !== "TRANSLATE_SELECTION") {
    return false;
  }

  translateFromSelection(message)
    .then(sendResponse)
    .catch((error) => {
      console.error("[Selection Translator] service worker failed", error);
      sendResponse({
        ok: false,
        errorCode: "SERVICE_WORKER_ERROR",
        message: "Translator worker failed."
      });
    });
  return true;
});

// Streaming translations from the content script. The page closes the port when
// the popup closes, which cancels the native host and its CLI process.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== TRANSLATE_PORT_NAME) {
    return;
  }

  const abortController = new AbortController();
  // The native host for this popup. The page opens the port when the RO button
  // appears and asks to prepare, so Claude can start before the click.
  const session = createNativeSession(connectNative);
  let open = true;
  port.onDisconnect.addListener(() => {
    open = false;
    abortController.abort();
    session.close();
  });

  function post(message) {
    if (!open) {
      return;
    }
    try {
      port.postMessage(message);
    } catch {
      open = false;
    }
  }

  port.onMessage.addListener((message) => {
    if (message?.type === "PREPARE_TRANSLATION") {
      prepareFromSelection(message, session).catch((error) => {
        console.warn("[Selection Translator] could not prepare the translation", error);
      });
      return;
    }
    if (message?.type !== "TRANSLATE_SELECTION") {
      return;
    }

    streamFromSelection(message, {
      session,
      signal: abortController.signal,
      onPartial: (text) => post({ type: "partial", text }),
      onProgress: (progress) => post({ type: "download", ...getProgress(progress) })
    })
      .then((result) => post({ type: "result", result }))
      .catch((error) => {
        console.error("[Selection Translator] streaming translation failed", error);
        post({
          type: "result",
          result: {
            ok: false,
            errorCode: "SERVICE_WORKER_ERROR",
            message: "Translator worker failed."
          }
        });
      });
  });
});

// Safari on phones and tablets has no such menu.
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) {
    return;
  }

  translateContextSelection(info, tab);
});

function createOwnEngine() {
  return createEngine(isSafariBuild() ? {
    store: createModelStore({ caches: createDatabaseCaches() }),
    reserveMemory: true
  } : {});
}

async function installContextMenu() {
  if (!chrome.contextMenus) {
    return;
  }

  await menuLanguage;
  const targetLang = await getTargetLang();
  chrome.action.setTitle({ title: t("Learn saved words") });
  chrome.contextMenus.remove(CONTEXT_MENU_ID, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(createContextMenuProperties(targetLang), () => {
      // Two calls at the same time: the other one created it.
      void chrome.runtime.lastError;
    });
  });
}

async function readMenuLanguage() {
  const settings = await chrome.storage.sync.get(["menuLang", "targetLang"]).catch(() => ({}));
  setLanguage({ ...settings, uiLanguage: chrome.i18n?.getUILanguage() });
}

async function chooseFirstSettings({ reason, previousVersion }) {
  const stored = await chrome.storage.sync.get(["provider", "targetLang"]);
  if (reason === "update" && isBefore(previousVersion, "0.4.0") && !stored.provider) {
    // Codex was the default until the built-in translator came.
    await chrome.storage.sync.set({ provider: "codex", targetLang: "ro" });
    return;
  }
  if (reason !== "install") {
    return;
  }
  if (!stored.targetLang) {
    const guess = guessLanguage([
      ...await chrome.i18n.getAcceptLanguages(),
      chrome.i18n.getUILanguage()
    ]);
    if (guess) {
      await chrome.storage.sync.set({ targetLang: guess });
    }
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
}

function isBefore(version, limit) {
  return String(version).localeCompare(limit, "en", { numeric: true }) < 0;
}

async function getTargetLang() {
  return getProviderOptions(await getSettings()).targetLang;
}

async function explainAfterSave(word, context) {
  try {
    const settings = await getSettings();
    if (!settings.explainSavedWords || getProviderOptions(settings).provider === "local") {
      return;
    }
    const result = await explainWord(word, context);
    if (!result.ok) {
      // The learn page offers to try again.
      console.warn("[Selection Translator] no word details", result.errorCode);
    }
  } catch (error) {
    console.warn("[Selection Translator] no word details", error);
  }
}

async function explainWord(word, context) {
  const { provider, model, effort } = getProviderOptions(await getSettings());
  if (provider === "local") {
    return {
      ok: false,
      errorCode: "PROVIDER_UNAVAILABLE",
      message: "Word details need Claude or Codex. Choose one in the options."
    };
  }
  const result = await explainWordWithNativeHost(
    { text: context.text || word.word, sentence: context.sentence },
    { provider, model, effort, targetLang: word.lang, connectNative }
  );
  if (!result.ok) {
    return result;
  }
  await vocabulary.setDetails(word.id, context, result.details);
  return { ok: true };
}

// Shows how many words are due and wakes up again when the next one is.
function updateBadge() {
  badgeUpdate = badgeUpdate.then(async () => {
    const { due, nextDueAt } = await vocabulary.getDueSummary({ lang: await getTargetLang() });
    await chrome.action.setBadgeBackgroundColor({ color: "#0f766e" });
    await chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
    await chrome.action.setBadgeText({ text: due > 999 ? "999+" : due ? String(due) : "" });
    if (nextDueAt === null) {
      await chrome.alarms.clear(DUE_ALARM);
    } else {
      await chrome.alarms.create(DUE_ALARM, { when: nextDueAt });
    }
  }).catch((error) => {
    console.error("[Selection Translator] could not update the badge", error);
  });
}

async function isLanguageReady() {
  return (await engine.status(await getTargetLang())).downloaded;
}

async function openLearnPage() {
  const url = chrome.runtime.getURL(LEARN_PAGE);
  const open = await findPage(url);
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows?.update?.(open.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url });
}

async function findPage(url) {
  if (chrome.runtime.getContexts) {
    const [open] = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [url] });
    return open;
  }
  const tab = (await chrome.tabs.query({})).find((tab) => tab.url === url);
  return tab && { tabId: tab.id, windowId: tab.windowId };
}

async function showsPdf(tab) {
  try {
    const answer = await chrome.tabs.sendMessage(tab.id, { type: "IS_PDF" }, { frameId: 0 });
    if (typeof answer === "boolean") {
      return answer;
    }
  } catch {
    // The tab was open before the extension was installed, or is not a web page.
  }
  return looksLikePdf(tab.url);
}

// Replaces the PDF in its tab, so that Back returns to it.
async function openReader(url, tab = null) {
  const readerUrl = chrome.runtime.getURL(getReaderPath(url));
  if (tab && !url.startsWith("blob:")) {
    await chrome.tabs.update(tab.id, { url: readerUrl });
  } else {
    await chrome.tabs.create({ url: readerUrl });
  }
}

async function runDiagnostic(message) {
  const settings = await getSettings();
  const saved = getProviderOptions({
    ...settings,
    provider: message.provider || settings.provider
  });
  // The options page sends its current (possibly unsaved) form values.
  const { provider, targetLang } = saved;
  if (provider === "local") {
    return runLocalDiagnostic(targetLang);
  }
  const model = typeof message.model === "string" ? message.model.trim() : saved.model;
  const effort = typeof message.effort === "string" ? message.effort.trim() : saved.effort;
  const result = await runBridgeDiagnostic({
    provider,
    model,
    effort,
    targetLang,
    nativeTimeoutMs: message.nativeTimeoutMs || 30_000,
    sendNativeMessage
  });
  logTranslationResult("diagnostic", provider, Date.now() - result.elapsedMs, result);
  return result;
}

async function runLocalDiagnostic(targetLang) {
  const startedAt = Date.now();
  const result = await translateSelectionLocally(
    { type: "TRANSLATE_SELECTION", text: "hello" },
    { targetLang, engine }
  );
  return { ...result, provider: "local", elapsedMs: Date.now() - startedAt };
}

async function translateFromSelection(message) {
  const { provider, model, effort, targetLang } = getProviderOptions(await getSettings());
  const startedAt = Date.now();

  const result = provider === "local" ? await translateSelectionLocally(message, {
    targetLang,
    engine
  }) : await translateSelectionWithNativeHost(message, {
    provider,
    model,
    effort,
    targetLang,
    cache: translationCache,
    sendNativeMessage
  });
  logTranslationResult("selection", provider, startedAt, result);
  return result;
}

async function prepareFromSelection(message, session) {
  const { provider, model, effort, targetLang } = getProviderOptions(await getSettings());
  if (provider === "local") {
    return engine.prepare(targetLang);
  }
  return prepareSelectionTranslation(message, {
    provider,
    model,
    effort,
    targetLang,
    cache: translationCache,
    session
  });
}

async function streamFromSelection(message, { session, signal, onPartial, onProgress }) {
  const { provider, model, effort, targetLang } = getProviderOptions(await getSettings());
  const startedAt = Date.now();

  const result = provider === "local" ? await translateSelectionLocally(message, {
    targetLang,
    engine,
    onPartial,
    onProgress,
    signal
  }) : await translateSelectionStreaming(message, {
    provider,
    model,
    effort,
    targetLang,
    cache: translationCache,
    connectNative,
    sendNativeMessage,
    session,
    onPartial,
    signal
  });
  if (result.errorCode !== "CANCELLED") {
    logTranslationResult("selection-stream", provider, startedAt, result);
  }
  return result;
}

async function translateContextSelection(info, tab) {
  const { provider, model, effort, targetLang } = getProviderOptions(await getSettings());
  const startedAt = Date.now();

  try {
    const result = await translateContextMenuSelection(info, tab, {
      provider,
      model,
      effort,
      targetLang,
      engine,
      cache: translationCache,
      connectNative,
      sendNativeMessage,
      sendTabMessage
    });
    if (result.shown === false && looksLikePdf(info.pageUrl)) {
      await openReader(info.pageUrl);
      return;
    }
    logTranslationResult("context-menu", provider, startedAt, result.result || result);
  } catch (error) {
    console.error("[Selection Translator] context menu translation failed", error);
    if (tab?.id !== undefined) {
      await sendTabMessage(tab.id, {
        type: "SHOW_TRANSLATION_RESULT",
        originalText: info.selectionText || "",
        result: {
          ok: false,
          errorCode: "SERVICE_WORKER_ERROR",
          message: "Translator worker failed."
        }
      }, info.frameId);
    }
  }
}

function sendTabMessage(tabId, message, frameId) {
  // Without a frameId Chrome delivers the message to every frame in the tab.
  return Number.isInteger(frameId)
    ? chrome.tabs.sendMessage(tabId, message, { frameId })
    : chrome.tabs.sendMessage(tabId, message);
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULT_SETTINGS, resolve);
  });
}

function connectNative(hostName) {
  return chrome.runtime.connectNative(hostName);
}

function sendNativeMessage(hostName, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(hostName, payload, (response) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      resolve(response);
    });
  });
}

function logTranslationResult(source, provider, startedAt, result) {
  const elapsedMs = Date.now() - startedAt;
  const payload = {
    source,
    provider,
    elapsedMs,
    ok: Boolean(result?.ok),
    cached: Boolean(result?.cached),
    errorCode: result?.errorCode
  };

  if (result?.ok) {
    console.info("[Selection Translator] translation complete", payload);
  } else {
    console.warn("[Selection Translator] translation failed", payload);
  }
}
