import {
  CONTEXT_MENU_ID,
  createContextMenuProperties,
  runBridgeDiagnostic,
  translateContextMenuSelection,
  translateSelectionWithNativeHost
} from "./service_logic.js";

installContextMenu();

chrome.runtime.onInstalled.addListener(installContextMenu);
chrome.runtime.onStartup?.addListener(installContextMenu);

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

async function runDiagnostic(message) {
  const { provider: savedProvider = "codex" } = await getSettings();
  const provider = message.provider || savedProvider;
  const result = await runBridgeDiagnostic({
    provider,
    nativeTimeoutMs: message.nativeTimeoutMs || 30_000,
    sendNativeMessage
  });
  logTranslationResult("diagnostic", provider, Date.now() - result.elapsedMs, result);
  return result;
}

async function translateFromSelection(message) {
  const { provider = "codex" } = await getSettings();
  const startedAt = Date.now();

  const result = await translateSelectionWithNativeHost(message, {
    provider,
    sendNativeMessage(hostName, payload) {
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
  });
  logTranslationResult("selection", provider, startedAt, result);
  return result;
}

async function translateContextSelection(info, tab) {
  const { provider = "codex" } = await getSettings();
  const startedAt = Date.now();

  try {
    const result = await translateContextMenuSelection(info, tab, {
      provider,
      sendNativeMessage,
      sendTabMessage(tabId, message) {
        return chrome.tabs.sendMessage(tabId, message);
      }
    });
    logTranslationResult("context-menu", provider, startedAt, result.result || result);
  } catch (error) {
    console.error("[RO Translator] context menu translation failed", error);
    if (tab?.id !== undefined) {
      await chrome.tabs.sendMessage(tab.id, {
        type: "SHOW_TRANSLATION_RESULT",
        originalText: info.selectionText || "",
        result: {
          ok: false,
          errorCode: "SERVICE_WORKER_ERROR",
          message: "Translator worker failed."
        }
      });
    }
  }
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get({ provider: "codex" }, resolve);
  });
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
    errorCode: result?.errorCode
  };

  if (result?.ok) {
    console.info("[RO Translator] translation complete", payload);
  } else {
    console.warn("[RO Translator] translation failed", payload);
  }
}
