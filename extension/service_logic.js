import "./messages.js";
import { getLanguageName } from "./engine/languages.js";
import { createCacheKey } from "./translation_cache.js";

const { getLanguage, t } = globalThis.SelectionTranslatorMessages;

export const HOST_NAME = "com.alex.english_romanian_selection_translator";
export const CONTEXT_MENU_ID = "translate-selection-ro";
export const DEFAULT_NATIVE_TIMEOUT_MS = 120_000;
// Longer than any article paragraph; the engine takes a few seconds for it.
export const MAX_LOCAL_TEXT_LENGTH = 10_000;

export function createContextMenuProperties(targetLang = "ro") {
  return {
    id: CONTEXT_MENU_ID,
    title: t("Translate selection to {language}", {
      language: getLanguageName(targetLang, getLanguage())
    }),
    contexts: ["selection"]
  };
}

export function createNativeRequest({
  text,
  provider = "codex",
  model = "",
  effort = "",
  targetLang = "ro",
  idFactory = defaultIdFactory
}) {
  const selectedText = typeof text === "string" ? text.trim() : "";
  if (!selectedText) {
    throw new Error("EMPTY_TEXT");
  }

  const request = {
    id: idFactory(),
    action: "translate",
    provider,
    text: selectedText,
    sourceLang: "en",
    targetLang
  };
  if (model) {
    request.model = model;
  }
  if (effort) {
    request.effort = effort;
  }
  return request;
}

export async function translateSelectionWithNativeHost(message, {
  provider = "codex",
  model = "",
  effort = "",
  targetLang = "ro",
  cache = null,
  idFactory = defaultIdFactory,
  nativeTimeoutMs = DEFAULT_NATIVE_TIMEOUT_MS,
  sendNativeMessage
} = {}) {
  if (!isTranslateSelectionMessage(message)) {
    return uiError("INVALID_MESSAGE", "Select English text to translate.");
  }

  let request;
  try {
    request = createNativeRequest({
      text: message.text,
      provider,
      model,
      effort,
      targetLang,
      idFactory
    });
  } catch {
    return uiError("EMPTY_TEXT", "Select English text to translate.");
  }

  const cacheKey = cache
    ? createCacheKey({ provider, model, effort, targetLang, text: request.text })
    : null;
  if (cache) {
    const cached = await safeCacheCall(() => cache.get(cacheKey));
    if (cached) {
      return { ok: true, translation: cached, cached: true };
    }
  }

  try {
    const response = await withTimeout(
      sendNativeMessage(HOST_NAME, request),
      nativeTimeoutMs
    );
    return finishNativeResponse(response, { cache, cacheKey });
  } catch (error) {
    if (error?.code === "NATIVE_HOST_TIMEOUT") {
      return uiError("NATIVE_HOST_TIMEOUT", "Translation timed out.");
    }
    return uiError("NATIVE_HOST_UNAVAILABLE", "Native translator bridge is unavailable.");
  }
}

// Uses the built-in translator. A word is translated in its sentence, when the
// message has one. onProgress reports the first download of a language.
export async function translateSelectionLocally(message, {
  targetLang = "ro",
  engine,
  onPartial,
  onProgress,
  signal
} = {}) {
  if (!isTranslateSelectionMessage(message)) {
    return uiError("INVALID_MESSAGE", "Select English text to translate.");
  }
  const text = message.text.trim();
  if (text.length > MAX_LOCAL_TEXT_LENGTH) {
    return uiError("TEXT_TOO_LARGE", mapNativeHostError("TEXT_TOO_LARGE"));
  }
  const result = await engine.translate({
    text,
    sentence: typeof message.sentence === "string" ? message.sentence : "",
    start: Number.isInteger(message.start) ? message.start : 0,
    language: targetLang
  }, { onPartial, onProgress, signal });
  if (!result.ok) {
    return uiError(result.errorCode, mapEngineError(result.errorCode));
  }
  if (!result.translation) {
    return uiError("EMPTY_PROVIDER_OUTPUT", mapNativeHostError("EMPTY_PROVIDER_OUTPUT"));
  }
  return {
    ok: true,
    translation: result.translation,
    ...(result.sentence ? { sentence: result.sentence } : {})
  };
}

function mapEngineError(errorCode) {
  switch (errorCode) {
    case "DOWNLOAD_FAILED":
      return "Could not download the language. Check your internet connection and try again.";
    case "DOWNLOAD_DAMAGED":
      return "The language download was damaged. Please try again.";
    case "UNSUPPORTED_LANGUAGE":
      return "This language is not available. Choose another one in the options.";
    case "CANCELLED":
      return "Translation was cancelled.";
    default:
      return "The translator stopped. Please try again.";
  }
}

// Streams the translation over a connectNative port. onPartial receives the
// translation so far. Falls back to the one-shot request when the port fails
// before any text arrived or the host could not read the streamed output.
export async function translateSelectionStreaming(message, {
  provider = "codex",
  model = "",
  effort = "",
  targetLang = "ro",
  cache = null,
  idFactory = defaultIdFactory,
  nativeTimeoutMs = DEFAULT_NATIVE_TIMEOUT_MS,
  connectNative,
  sendNativeMessage,
  session = null,
  onPartial,
  signal
} = {}) {
  const oneShot = () => translateSelectionWithNativeHost(message, {
    provider,
    model,
    effort,
    targetLang,
    cache,
    idFactory,
    nativeTimeoutMs,
    sendNativeMessage
  });

  if (typeof connectNative !== "function") {
    return oneShot();
  }
  if (!isTranslateSelectionMessage(message)) {
    return uiError("INVALID_MESSAGE", "Select English text to translate.");
  }

  let request;
  try {
    request = createNativeRequest({ text: message.text, provider, model, effort, targetLang, idFactory });
  } catch {
    return uiError("EMPTY_TEXT", "Select English text to translate.");
  }

  const cacheKey = cache
    ? createCacheKey({ provider, model, effort, targetLang, text: request.text })
    : null;
  if (cache) {
    const cached = await safeCacheCall(() => cache.get(cacheKey));
    if (cached) {
      return { ok: true, translation: cached, cached: true };
    }
  }

  const outcome = await streamFromNativeHost({
    request: { ...request, stream: true },
    connectNative,
    session,
    nativeTimeoutMs,
    onPartial,
    signal
  });

  switch (outcome.type) {
    case "cancelled":
      return uiError("CANCELLED", "Translation was cancelled.");
    case "timeout":
      return uiError("NATIVE_HOST_TIMEOUT", "Translation timed out.");
    case "disconnected":
      return outcome.sawPartial
        ? uiError("NATIVE_HOST_UNAVAILABLE", "Native translator bridge is unavailable.")
        : oneShot();
    default:
      if (outcome.response?.errorCode === "STREAM_PARSE_FAILED") {
        return oneShot();
      }
      return finishNativeResponse(outcome.response, { cache, cacheKey });
  }
}

// Asks the native host about a saved word. Uses a port rather than a single
// message because an open port keeps the service worker alive.
export async function explainWordWithNativeHost({ text, sentence = "" }, {
  provider = "codex",
  model = "",
  effort = "",
  targetLang = "ro",
  idFactory = defaultIdFactory,
  nativeTimeoutMs = DEFAULT_NATIVE_TIMEOUT_MS,
  connectNative
} = {}) {
  const outcome = await streamFromNativeHost({
    request: {
      ...createNativeRequest({ text, provider, model, effort, targetLang, idFactory }),
      action: "explain",
      sentence
    },
    connectNative,
    nativeTimeoutMs
  });
  if (outcome.type === "timeout") {
    return uiError("NATIVE_HOST_TIMEOUT", "Getting word details timed out.");
  }
  if (outcome.type !== "response") {
    return uiError("NATIVE_HOST_UNAVAILABLE", "Native translator bridge is unavailable.");
  }
  const { ok, details, errorCode } = outcome.response;
  return ok && details
    ? { ok: true, details }
    : uiError(errorCode || "NATIVE_HOST_ERROR", mapNativeHostError(errorCode));
}

// One native host connection shared by the requests of one popup: `prepare`
// starts the provider when the RO button appears, and the translation that
// follows reuses the same host. Reconnects if the host went away.
export function createNativeSession(connectNative) {
  let port = null;
  const listeners = new Set();

  function ensurePort() {
    if (port) {
      return port;
    }
    const next = connectNative(HOST_NAME);
    port = next;
    next.onMessage.addListener((frame) => {
      for (const listener of [...listeners]) {
        listener.onFrame(frame);
      }
    });
    next.onDisconnect.addListener(() => {
      if (port === next) {
        port = null;
      }
      for (const listener of [...listeners]) {
        listener.onDisconnect();
      }
    });
    return next;
  }

  return {
    // Sends a request; listener gets { onFrame, onDisconnect }. Returns a
    // function that removes the listener. Throws if the host can't be reached.
    post(request, listener = null) {
      const target = ensurePort();
      if (listener) {
        listeners.add(listener);
      }
      try {
        target.postMessage(request);
      } catch (error) {
        listeners.delete(listener);
        throw error;
      }
      return () => listeners.delete(listener);
    },

    // Closing the connection stops the host and any CLI it started.
    close() {
      const current = port;
      port = null;
      listeners.clear();
      try {
        current?.disconnect();
      } catch {
        // Already disconnected.
      }
    }
  };
}

// Starts Claude ahead of the translation of this selection (see
// createNativeSession). Skipped for Codex and for cached selections.
export async function prepareSelectionTranslation(message, {
  provider = "codex",
  model = "",
  effort = "",
  targetLang = "ro",
  cache = null,
  idFactory = defaultIdFactory,
  session
} = {}) {
  if (provider !== "claude" || !session) {
    return false;
  }
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  if (!text) {
    return false;
  }
  if (cache) {
    const cached = await safeCacheCall(() => cache.get(createCacheKey({ provider, model, effort, targetLang, text })));
    if (cached) {
      return false;
    }
  }
  const request = { id: idFactory(), action: "prepare", provider, sourceLang: "en", targetLang };
  if (model) {
    request.model = model;
  }
  if (effort) {
    request.effort = effort;
  }
  try {
    session.post(request);
    return true;
  } catch {
    return false;
  }
}

function streamFromNativeHost({ request, connectNative, session = null, nativeTimeoutMs, onPartial, signal }) {
  return new Promise((resolve) => {
    // Without a shared session, this request has the connection to itself.
    const owned = !session;
    let host;
    let removeListener = () => {};
    let settled = false;
    let sawPartial = false;
    let timeout;

    function settle(outcome, { disconnect = true } = {}) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener?.("abort", onAbort);
      removeListener();
      if (disconnect && owned) {
        host?.close();
      }
      resolve(outcome);
    }

    function onAbort() {
      settle({ type: "cancelled" });
    }

    if (signal?.aborted) {
      resolve({ type: "cancelled" });
      return;
    }

    host = session || createNativeSession(connectNative);

    function onFrame(frame) {
      if (!frame || typeof frame !== "object") {
        return;
      }
      if (frame.id !== request.id && frame.id !== null) {
        return;
      }
      if (frame.type === "partial") {
        if (typeof frame.text === "string" && frame.text) {
          sawPartial = true;
          try {
            onPartial?.(frame.text);
          } catch {
            // The page may have gone away; keep translating.
          }
        }
        return;
      }
      if (Object.hasOwn(frame, "ok")) {
        settle({ type: "response", response: frame });
      }
    }

    function onDisconnect() {
      settle({ type: "disconnected", sawPartial }, { disconnect: false });
    }

    signal?.addEventListener?.("abort", onAbort, { once: true });
    if (Number.isFinite(nativeTimeoutMs) && nativeTimeoutMs > 0) {
      timeout = setTimeout(() => settle({ type: "timeout" }), nativeTimeoutMs);
    }

    try {
      removeListener = host.post(request, { onFrame, onDisconnect });
    } catch {
      settle({ type: "disconnected", sawPartial: false });
    }
  });
}

async function finishNativeResponse(response, { cache, cacheKey }) {
  if (response?.ok) {
    const translation = String(response.translation || "").trim();
    if (cache && translation) {
      await safeCacheCall(() => cache.set(cacheKey, translation));
    }
    return {
      ok: true,
      translation
    };
  }

  return uiError(
    response?.errorCode || "NATIVE_HOST_ERROR",
    mapNativeHostError(response?.errorCode)
  );
}

export async function translateContextMenuSelection(info, tab, {
  provider = "codex",
  model = "",
  effort = "",
  targetLang = "ro",
  cache = null,
  idFactory = defaultIdFactory,
  connectNative,
  sendNativeMessage,
  sendTabMessage,
  engine
} = {}) {
  if (!info || info.menuItemId !== CONTEXT_MENU_ID) {
    return { handled: false };
  }

  let originalText = typeof info.selectionText === "string"
    ? info.selectionText.trim()
    : "";
  const canShow = tab?.id !== undefined && typeof sendTabMessage === "function";
  const requestId = idFactory();
  // Only the frame that holds the selection shows the popup.
  let { frameId } = info;
  const showInPage = (message) => sendTabMessage(
    tab.id,
    { ...message, requestId, originalText },
    frameId
  );
  const showProgress = (message) => {
    Promise.resolve(showInPage(message)).catch(() => {});
  };

  // The page answers with the sentence around the selection.
  let shown = null;
  if (canShow) {
    const loading = { type: "SHOW_TRANSLATION_LOADING" };
    try {
      shown = await showInPage(loading);
    } catch {
      // Chrome shows a PDF in a frame without this extension: use the page
      // around it.
      frameId = 0;
      try {
        shown = await showInPage(loading);
      } catch {
        return { handled: true, shown: false };
      }
    }
    // The PDF reader knows the text better than Chrome does.
    if (typeof shown?.text === "string" && shown.text) {
      originalText = shown.text;
    }
  }
  const onPartial = canShow
    ? (text) => showProgress({ type: "SHOW_TRANSLATION_PROGRESS", text })
    : undefined;

  const result = provider === "local" ? await translateSelectionLocally(
    { type: "TRANSLATE_SELECTION", text: originalText, ...getContext(shown) },
    {
      targetLang,
      engine,
      onPartial,
      onProgress: canShow
        ? (progress) => showProgress({ type: "SHOW_TRANSLATION_DOWNLOAD", ...getProgress(progress) })
        : undefined
    }
  ) : await translateSelectionStreaming(
    {
      type: "TRANSLATE_SELECTION",
      text: originalText
    },
    {
      provider,
      model,
      effort,
      targetLang,
      cache,
      idFactory,
      connectNative,
      sendNativeMessage,
      onPartial
    }
  );

  if (canShow) {
    await showInPage({ type: "SHOW_TRANSLATION_RESULT", result });
  }

  return {
    handled: true,
    result
  };
}

function getContext(answer) {
  return typeof answer?.sentence === "string"
    ? { sentence: answer.sentence, start: answer.start }
    : {};
}

export function getProgress({ loaded, total }) {
  return { loaded, total };
}

export async function runBridgeDiagnostic({
  provider = "codex",
  model = "",
  effort = "",
  idFactory = () => "diagnostic",
  nativeTimeoutMs = DEFAULT_NATIVE_TIMEOUT_MS,
  now = () => Date.now(),
  sendNativeMessage
} = {}) {
  const startedAt = now();
  const result = await translateSelectionWithNativeHost(
    {
      type: "TRANSLATE_SELECTION",
      text: "hello"
    },
    {
      provider,
      model,
      effort,
      idFactory,
      nativeTimeoutMs,
      sendNativeMessage
    }
  );
  const elapsedMs = now() - startedAt;

  if (result.ok) {
    return {
      ok: true,
      provider,
      elapsedMs,
      translation: result.translation
    };
  }

  return {
    ok: false,
    provider,
    elapsedMs,
    errorCode: result.errorCode,
    message: result.message
  };
}

function isTranslateSelectionMessage(message) {
  return (
    message &&
    typeof message === "object" &&
    message.type === "TRANSLATE_SELECTION" &&
    typeof message.text === "string" &&
    message.text.trim().length > 0
  );
}

function mapNativeHostError(errorCode) {
  switch (errorCode) {
    case "EMPTY_TEXT":
      return "Select English text to translate.";
    case "TEXT_TOO_LARGE":
      return "Selected text is too long.";
    case "UNKNOWN_PROVIDER":
    case "PROVIDER_UNAVAILABLE":
      return "Selected translation provider is unavailable.";
    case "CANCELLED":
      return "Translation was cancelled.";
    case "INVALID_MODEL":
    case "INVALID_EFFORT":
      return "Model or effort setting is not supported. Check the extension options.";
    case "PROVIDER_NOT_FOUND":
      return "Translation provider CLI was not found.";
    case "PROVIDER_OUTDATED":
      return "This Codex version cannot be used safely. Update Codex, or choose Claude in the options.";
    case "PROVIDER_TIMEOUT":
      return "Translation provider timed out.";
    case "EMPTY_PROVIDER_OUTPUT":
      return "Translation provider returned no text.";
    case "EXPLAIN_PARSE_FAILED":
      return "Could not read the word details.";
    case "PROVIDER_EXIT":
    case "PROVIDER_ERROR":
    case "PROVIDER_SPAWN_FAILED":
      return "Translation provider failed.";
    default:
      return "Translation failed.";
  }
}

async function safeCacheCall(fn) {
  try {
    return await fn();
  } catch {
    // A broken cache must never block a translation.
    return null;
  }
}

function uiError(errorCode, message) {
  return {
    ok: false,
    errorCode,
    message
  };
}

function withTimeout(promise, timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }

  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => {
      const error = new Error("Native host request timed out.");
      error.code = "NATIVE_HOST_TIMEOUT";
      reject(error);
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeout);
  });
}

function defaultIdFactory() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
