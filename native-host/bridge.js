import { createDefaultProviders } from "./providers.js";

export const MAX_TEXT_LENGTH = 2_000;
export const SUPPORTED_ACTIONS = new Set(["translate", "explain", "prepare"]);
export const SUPPORTED_PROVIDERS = new Set(["codex", "claude"]);
export const SUPPORTED_EFFORTS = {
  codex: new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]),
  claude: new Set(["low", "medium", "high", "xhigh", "max"])
};
// Model IDs and aliases such as "haiku", "claude-haiku-4-5", "sonnet[1m]" or
// "gpt-5-mini". Must not start with "-" so it can never be read as a CLI flag.
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$/;

class NativeRequestError extends Error {
  constructor(errorCode, message, id = null) {
    super(message);
    this.name = "NativeRequestError";
    this.errorCode = errorCode;
    this.id = id;
  }
}

export function validateNativeRequest(request) {
  const id = request && Object.hasOwn(request, "id") ? request.id : null;

  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new NativeRequestError("INVALID_REQUEST", "Native request must be an object.", id);
  }

  if (!SUPPORTED_ACTIONS.has(request.action)) {
    throw new NativeRequestError("UNKNOWN_ACTION", "Unsupported native host action.", id);
  }

  if (!SUPPORTED_PROVIDERS.has(request.provider)) {
    throw new NativeRequestError("UNKNOWN_PROVIDER", "Unsupported translation provider.", id);
  }

  // prepare starts the provider ahead of a translation and carries no text.
  const needsText = request.action !== "prepare";
  if (needsText && (typeof request.text !== "string" || request.text.trim().length === 0)) {
    throw new NativeRequestError("EMPTY_TEXT", "Select English text to translate.", id);
  }

  const text = typeof request.text === "string" ? request.text.trim() : "";
  if (text.length > MAX_TEXT_LENGTH) {
    throw new NativeRequestError(
      "TEXT_TOO_LARGE",
      `Selected text must be ${MAX_TEXT_LENGTH} characters or fewer.`,
      id
    );
  }

  const model = request.model ?? "";
  if (typeof model !== "string" || (model && !MODEL_PATTERN.test(model))) {
    throw new NativeRequestError("INVALID_MODEL", "Unsupported model name.", id);
  }

  const effort = request.effort ?? "";
  if (typeof effort !== "string" || (effort && !SUPPORTED_EFFORTS[request.provider].has(effort))) {
    throw new NativeRequestError("INVALID_EFFORT", "Unsupported effort level.", id);
  }

  const sourceLang = request.sourceLang || "en";
  const targetLang = request.targetLang || "ro";
  if (!isLanguage(sourceLang) || !isLanguage(targetLang)) {
    throw new NativeRequestError("INVALID_REQUEST", "Unsupported language.", id);
  }

  if (request.stream !== undefined && typeof request.stream !== "boolean") {
    throw new NativeRequestError("INVALID_REQUEST", "Native request stream flag must be a boolean.", id);
  }

  const sentence = request.sentence ?? "";
  if (typeof sentence !== "string" || sentence.length > MAX_TEXT_LENGTH) {
    throw new NativeRequestError("INVALID_REQUEST", "Native request sentence is invalid.", id);
  }

  const validRequest = {
    id,
    action: request.action,
    provider: request.provider,
    text,
    sourceLang,
    targetLang
  };
  if (model) {
    validRequest.model = model;
  }
  if (effort) {
    validRequest.effort = effort;
  }
  if (request.stream) {
    validRequest.stream = true;
  }
  if (request.action === "explain") {
    validRequest.sentence = sentence.trim();
  }
  return validRequest;
}

// Language tags such as "ro" or "zh-Hans"; they become part of the prompt.
function isLanguage(value) {
  return typeof value === "string" && /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/.test(value);
}

// One set of providers per host process, so a process started by `prepare`
// is still there for the `translate` that follows on the same connection.
let sharedProviders = null;

// With `stream: true` and an onPartial callback, partial translations are
// reported as { id, type: "partial", text } before the final response.
export async function handleNativeRequest(request, {
  providers = (sharedProviders ??= createDefaultProviders()),
  onPartial,
  signal
} = {}) {
  let validRequest;

  try {
    validRequest = validateNativeRequest(request);
  } catch (error) {
    if (error instanceof NativeRequestError) {
      return errorResponse(error.id, error.errorCode, error.message);
    }
    return errorResponse(request?.id ?? null, "INVALID_REQUEST", "Native request is invalid.");
  }

  const provider = providers[validRequest.provider];
  if (validRequest.action === "prepare") {
    // Only providers that can start ahead of time (Claude) do anything here.
    let prepared = false;
    try {
      prepared = typeof provider?.prepare === "function" && Boolean(provider.prepare({
        model: validRequest.model || "",
        effort: validRequest.effort || "",
        sourceLang: validRequest.sourceLang,
        targetLang: validRequest.targetLang,
        signal
      }));
    } catch {
      prepared = false;
    }
    return { id: validRequest.id, ok: true, prepared };
  }
  if (!provider || typeof provider[validRequest.action] !== "function") {
    return errorResponse(
      validRequest.id,
      "PROVIDER_UNAVAILABLE",
      "Selected translation provider is unavailable."
    );
  }

  try {
    const options = {
      text: validRequest.text,
      sourceLang: validRequest.sourceLang,
      targetLang: validRequest.targetLang,
      model: validRequest.model || "",
      effort: validRequest.effort || "",
      signal
    };
    if (validRequest.action === "explain") {
      const result = await provider.explain({ ...options, sentence: validRequest.sentence });
      return result?.ok
        ? { id: validRequest.id, ok: true, details: result.details }
        : errorResponse(
          validRequest.id,
          result?.errorCode || "PROVIDER_ERROR",
          result?.message || "Translation provider failed."
        );
    }

    const canStream = validRequest.stream &&
      typeof onPartial === "function" &&
      typeof provider.translateStream === "function";
    const result = canStream
      ? await provider.translateStream({
        ...options,
        onPartial(text) {
          onPartial({ id: validRequest.id, type: "partial", text });
        }
      })
      : await provider.translate(options);

    if (!result?.ok) {
      return errorResponse(
        validRequest.id,
        result?.errorCode || "PROVIDER_ERROR",
        result?.message || "Translation provider failed."
      );
    }

    const translation = String(result.translation || "").trim();
    if (!translation) {
      return errorResponse(
        validRequest.id,
        "EMPTY_PROVIDER_OUTPUT",
        "Translation provider returned no text."
      );
    }

    return {
      id: validRequest.id,
      ok: true,
      translation
    };
  } catch {
    return errorResponse(validRequest.id, "PROVIDER_ERROR", "Translation provider failed.");
  }
}

function errorResponse(id, errorCode, message) {
  return {
    id: id ?? null,
    ok: false,
    errorCode,
    message
  };
}
