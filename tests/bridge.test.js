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
