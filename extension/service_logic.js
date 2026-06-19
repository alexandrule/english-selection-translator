export const HOST_NAME = "com.alex.english_romanian_selection_translator";
export const CONTEXT_MENU_ID = "translate-selection-ro";
export const CONTEXT_MENU_TITLE = "RO: Translate selection to Romanian";
export const DEFAULT_NATIVE_TIMEOUT_MS = 120_000;

export function createContextMenuProperties() {
  return {
    id: CONTEXT_MENU_ID,
    title: CONTEXT_MENU_TITLE,
    contexts: ["selection"]
  };
}

export function createNativeRequest({
  text,
  provider = "codex",
  idFactory = defaultIdFactory
}) {
  const selectedText = typeof text === "string" ? text.trim() : "";
  if (!selectedText) {
    throw new Error("EMPTY_TEXT");
  }

  return {
    id: idFactory(),
    action: "translate",
    provider,
    text: selectedText,
    sourceLang: "en",
    targetLang: "ro"
  };
}

export async function translateSelectionWithNativeHost(message, {
  provider = "codex",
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
      idFactory
    });
  } catch {
    return uiError("EMPTY_TEXT", "Select English text to translate.");
  }

  try {
    const response = await withTimeout(
      sendNativeMessage(HOST_NAME, request),
      nativeTimeoutMs
    );
    if (response?.ok) {
      return {
        ok: true,
        translation: String(response.translation || "").trim()
      };
    }

    return uiError(
      response?.errorCode || "NATIVE_HOST_ERROR",
      mapNativeHostError(response?.errorCode)
    );
  } catch (error) {
    if (error?.code === "NATIVE_HOST_TIMEOUT") {
      return uiError("NATIVE_HOST_TIMEOUT", "Translation timed out.");
    }
    return uiError("NATIVE_HOST_UNAVAILABLE", "Native translator bridge is unavailable.");
  }
}

export async function translateContextMenuSelection(info, tab, {
  provider = "codex",
  idFactory = defaultIdFactory,
  sendNativeMessage,
  sendTabMessage
} = {}) {
  if (!info || info.menuItemId !== CONTEXT_MENU_ID) {
    return { handled: false };
  }

  const originalText = typeof info.selectionText === "string"
    ? info.selectionText.trim()
    : "";
  const result = await translateSelectionWithNativeHost(
    {
      type: "TRANSLATE_SELECTION",
      text: originalText
    },
    {
      provider,
      idFactory,
      sendNativeMessage
    }
  );

  if (tab?.id !== undefined && typeof sendTabMessage === "function") {
    await sendTabMessage(tab.id, {
      type: "SHOW_TRANSLATION_RESULT",
      originalText,
      result
    });
  }

  return {
    handled: true,
    result
  };
}

export async function runBridgeDiagnostic({
  provider = "codex",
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
    case "PROVIDER_NOT_FOUND":
      return "Translation provider CLI was not found.";
    case "PROVIDER_TIMEOUT":
      return "Translation provider timed out.";
    case "EMPTY_PROVIDER_OUTPUT":
      return "Translation provider returned no text.";
    case "PROVIDER_EXIT":
    case "PROVIDER_ERROR":
    case "PROVIDER_SPAWN_FAILED":
      return "Translation provider failed.";
    default:
      return "Translation failed.";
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
