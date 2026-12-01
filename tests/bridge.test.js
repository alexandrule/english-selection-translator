import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_TEXT_LENGTH,
  handleNativeRequest,
  validateNativeRequest
} from "../native-host/bridge.js";

const providers = {
  codex: {
    async translate() {
      return { ok: true, translation: "Salut" };
    }
  },
  claude: {
    async translate() {
      return { ok: true, translation: "Buna" };
    }
  }
};

test("validates and handles a translation request", async () => {
  const request = {
    id: "1",
    action: "translate",
    provider: "codex",
    text: "Hello",
    sourceLang: "en",
    targetLang: "ro"
  };

  assert.deepEqual(validateNativeRequest(request), {
    id: "1",
    action: "translate",
    provider: "codex",
    text: "Hello",
    sourceLang: "en",
    targetLang: "ro"
  });

  assert.deepEqual(await handleNativeRequest(request, { providers }), {
    id: "1",
    ok: true,
    translation: "Salut"
  });
});

test("rejects empty selected text with a stable error shape", async () => {
  const response = await handleNativeRequest(
    { id: "empty", action: "translate", provider: "codex", text: "   " },
    { providers }
  );

  assert.deepEqual(Object.keys(response).sort(), [
    "errorCode",
    "id",
    "message",
    "ok"
  ]);
  assert.equal(response.id, "empty");
  assert.equal(response.ok, false);
  assert.equal(response.errorCode, "EMPTY_TEXT");
});

test("rejects unknown actions", async () => {
  const response = await handleNativeRequest(
    { id: "bad-action", action: "summarize", provider: "codex", text: "Hello" },
    { providers }
  );

  assert.equal(response.ok, false);
  assert.equal(response.errorCode, "UNKNOWN_ACTION");
});

test("rejects unknown providers", async () => {
  const response = await handleNativeRequest(
    { id: "bad-provider", action: "translate", provider: "gemini", text: "Hello" },
    { providers }
  );

  assert.equal(response.ok, false);
  assert.equal(response.errorCode, "UNKNOWN_PROVIDER");
});

test("rejects oversized selected text", async () => {
  const response = await handleNativeRequest(
    {
      id: "too-large",
      action: "translate",
      provider: "claude",
      text: "x".repeat(MAX_TEXT_LENGTH + 1)
    },
    { providers }
  );

  assert.equal(response.ok, false);
  assert.equal(response.errorCode, "TEXT_TOO_LARGE");
});

test("passes valid model and effort through to the provider", async () => {
  let received;
  const response = await handleNativeRequest(
    {
      id: "fast",
      action: "translate",
      provider: "claude",
      text: "Hello",
      model: "haiku",
      effort: "low"
    },
    {
      providers: {
        claude: {
          async translate(options) {
            received = options;
            return { ok: true, translation: "Salut" };
          }
        }
      }
    }
  );

  assert.equal(response.ok, true);
  assert.equal(received.model, "haiku");
  assert.equal(received.effort, "low");
});

test("omits model and effort when not provided", () => {
  const valid = validateNativeRequest({
    id: "plain",
    action: "translate",
    provider: "codex",
    text: "Hello"
  });

  assert.equal(Object.hasOwn(valid, "model"), false);
  assert.equal(Object.hasOwn(valid, "effort"), false);
});

test("rejects model names that could be read as CLI flags", async () => {
  for (const model of ["--dangerously-skip-permissions", "-x", "haiku low", "a".repeat(81), 42]) {
    const response = await handleNativeRequest(
      { id: "bad-model", action: "translate", provider: "claude", text: "Hello", model },
      { providers }
    );
    assert.equal(response.errorCode, "INVALID_MODEL", String(model));
  }
});

test("rejects effort levels the provider does not support", async () => {
  const claudeMinimal = await handleNativeRequest(
    { id: "e1", action: "translate", provider: "claude", text: "Hello", effort: "minimal" },
    { providers }
  );
  const codexUnknown = await handleNativeRequest(
    { id: "e2", action: "translate", provider: "codex", text: "Hello", effort: "turbo" },
    { providers }
  );

  assert.equal(claudeMinimal.errorCode, "INVALID_EFFORT");
  assert.equal(codexUnknown.errorCode, "INVALID_EFFORT");
});
