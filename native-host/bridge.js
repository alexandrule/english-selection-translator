import { createDefaultProviders } from "./providers.js";

export const MAX_TEXT_LENGTH = 2_000;
export const SUPPORTED_PROVIDERS = new Set(["codex", "claude"]);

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

  if (request.action !== "translate") {
    throw new NativeRequestError("UNKNOWN_ACTION", "Unsupported native host action.", id);
  }

  if (!SUPPORTED_PROVIDERS.has(request.provider)) {
    throw new NativeRequestError("UNKNOWN_PROVIDER", "Unsupported translation provider.", id);
  }

  if (typeof request.text !== "string" || request.text.trim().length === 0) {
    throw new NativeRequestError("EMPTY_TEXT", "Select English text to translate.", id);
  }

  const text = request.text.trim();
  if (text.length > MAX_TEXT_LENGTH) {
    throw new NativeRequestError(
      "TEXT_TOO_LARGE",
      `Selected text must be ${MAX_TEXT_LENGTH} characters or fewer.`,
      id
    );
  }

  return {
    id,
    action: "translate",
    provider: request.provider,
    text,
    sourceLang: request.sourceLang || "en",
    targetLang: request.targetLang || "ro"
  };
}

export async function handleNativeRequest(request, {
  providers = createDefaultProviders()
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
  if (!provider || typeof provider.translate !== "function") {
    return errorResponse(
      validRequest.id,
      "PROVIDER_UNAVAILABLE",
      "Selected translation provider is unavailable."
    );
  }

  try {
    const result = await provider.translate({
      text: validRequest.text,
      sourceLang: validRequest.sourceLang,
      targetLang: validRequest.targetLang
    });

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
