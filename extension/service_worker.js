import {
  CONTEXT_MENU_ID,
  createContextMenuProperties,
  createNativeSession,
  explainWordWithNativeHost,
  prepareSelectionTranslation,
  runBridgeDiagnostic,
  translateContextMenuSelection,
  translateSelectionStreaming,
  translateSelectionWithNativeHost
} from "./service_logic.js";

export const TRANSLATE_PORT_NAME = "translate-selection";
import { formatDue } from "./learn_logic.js";
import { DEFAULT_SETTINGS, getProviderOptions } from "./settings.js";
import { createTranslationCache } from "./translation_cache.js";
import { createVocabularyStore } from "./vocabulary_store.js";

const translationCache = createTranslationCache({
  storage: {
    get: (key) => chrome.storage.local.get(key),
    set: (items) => chrome.storage.local.set(items),
    remove: (key) => chrome.storage.local.remove(key)
  }
});

const vocabulary = createVocabularyStore();

const LEARN_PAGE = "learn.html";
const DUE_ALARM = "words-due";
let badgeUpdate = Promise.resolve();

installContextMenu();

chrome.runtime.onInstalled.addListener(installContextMenu);
chrome.runtime.onStartup?.addListener(installContextMenu);

// Runs whenever the worker starts, including browser startup.
updateBadge();
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === DUE_ALARM) {
    updateBadge();
  }
});

chrome.action.onClicked.addListener(openLearnPage);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "PING_TRANSLATOR_WORKER") {
    sendResponse({
      ok: true,
      worker: "alive",
      version: chrome.runtime.getManifest?.().version || "unknown",
      at: new Date().toISOString()
    });
    return false;
  }

  if (message?.type === "SAVE_WORD") {
    vocabulary.save(message)
      .then(({ status, word, context }) => {
        sendResponse({ ok: true, status });
        updateBadge();
        if (status !== "unchanged") {
          explainAfterSave(word, context);
        }
      })
      .catch((error) => {
        console.error("[RO Translator] could not save word", error);
        sendResponse({ ok: false, errorCode: error?.code || "SAVE_FAILED" });
      });
    return true;
  }

  if (message?.type === "EXPLAIN_WORD") {
    vocabulary.get(message.id)
      .then((word) => explainWord(word, message.context))
      .then(sendResponse)
      .catch((error) => {
        console.error("[RO Translator] could not get word details", error);
        sendResponse({ ok: false, errorCode: error?.code || "EXPLAIN_FAILED", message: error?.message });
      });
    return true;
  }

  if (message?.type === "FIND_WORD") {
    vocabulary.find(message)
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
        console.error("[RO Translator] could not look up word", error);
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
        console.error("[RO Translator] diagnostic failed", error);
        sendResponse({
          ok: false,
          provider: message.provider || "codex",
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
      console.error("[RO Translator] service worker failed", error);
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
        console.warn("[RO Translator] could not prepare the translation", error);
      });
      return;
    }
    if (message?.type !== "TRANSLATE_SELECTION") {
      return;
    }

    streamFromSelection(message, {
      session,
      signal: abortController.signal,
      onPartial: (text) => post({ type: "partial", text })
    })
      .then((result) => post({ type: "result", result }))
      .catch((error) => {
        console.error("[RO Translator] streaming translation failed", error);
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

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) {
    return;
  }

  translateContextSelection(info, tab);
});

function installContextMenu() {
  if (!chrome.contextMenus) {
    return;
  }

  chrome.contextMenus.remove(CONTEXT_MENU_ID, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(createContextMenuProperties());
  });
}

async function explainAfterSave(word, context) {
  try {
    const { explainSavedWords } = await getSettings();
    if (!explainSavedWords) {
      return;
    }
    const result = await explainWord(word, context);
    if (!result.ok) {
      // The learn page offers to try again.
      console.warn("[RO Translator] no word details", result.errorCode);
    }
  } catch (error) {
    console.warn("[RO Translator] no word details", error);
  }
}

async function explainWord(word, context) {
  const { provider, model, effort } = getProviderOptions(await getSettings());
  const result = await explainWordWithNativeHost(
    { text: context.text || word.word, sentence: context.sentence },
    { provider, model, effort, connectNative }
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
    const { due, nextDueAt } = await vocabulary.getDueSummary();
    await chrome.action.setBadgeBackgroundColor({ color: "#0f766e" });
    await chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
    await chrome.action.setBadgeText({ text: due > 999 ? "999+" : due ? String(due) : "" });
    if (nextDueAt === null) {
      await chrome.alarms.clear(DUE_ALARM);
    } else {
      await chrome.alarms.create(DUE_ALARM, { when: nextDueAt });
    }
  }).catch((error) => {
    console.error("[RO Translator] could not update the badge", error);
  });
}

async function openLearnPage() {
  const url = chrome.runtime.getURL(LEARN_PAGE);
  const [open] = await chrome.runtime.getContexts?.({
    contextTypes: ["TAB"],
    documentUrls: [url]
  }) || [];
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url });
}

async function runDiagnostic(message) {
  const settings = await getSettings();
  const saved = getProviderOptions({
    ...settings,
    provider: message.provider || settings.provider
  });
  // The options page sends its current (possibly unsaved) form values.
  const provider = saved.provider;
  const model = typeof message.model === "string" ? message.model.trim() : saved.model;
  const effort = typeof message.effort === "string" ? message.effort.trim() : saved.effort;
  const result = await runBridgeDiagnostic({
    provider,
    model,
    effort,
    nativeTimeoutMs: message.nativeTimeoutMs || 30_000,
    sendNativeMessage
  });
  logTranslationResult("diagnostic", provider, Date.now() - result.elapsedMs, result);
  return result;
}

async function translateFromSelection(message) {
  const { provider, model, effort } = getProviderOptions(await getSettings());
  const startedAt = Date.now();

  const result = await translateSelectionWithNativeHost(message, {
    provider,
    model,
    effort,
    cache: translationCache,
    sendNativeMessage
  });
  logTranslationResult("selection", provider, startedAt, result);
  return result;
}

async function prepareFromSelection(message, session) {
  const { provider, model, effort } = getProviderOptions(await getSettings());
  return prepareSelectionTranslation(message, {
    provider,
    model,
    effort,
    cache: translationCache,
    session
  });
}

async function streamFromSelection(message, { session, signal, onPartial }) {
  const { provider, model, effort } = getProviderOptions(await getSettings());
  const startedAt = Date.now();

  const result = await translateSelectionStreaming(message, {
    provider,
    model,
    effort,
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
  const { provider, model, effort } = getProviderOptions(await getSettings());
  const startedAt = Date.now();

  try {
    const result = await translateContextMenuSelection(info, tab, {
      provider,
      model,
      effort,
      cache: translationCache,
      connectNative,
      sendNativeMessage,
      sendTabMessage
    });
    logTranslationResult("context-menu", provider, startedAt, result.result || result);
  } catch (error) {
    console.error("[RO Translator] context menu translation failed", error);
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
    console.info("[RO Translator] translation complete", payload);
  } else {
    console.warn("[RO Translator] translation failed", payload);
  }
}
