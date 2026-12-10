import assert from "node:assert/strict";
import test from "node:test";

import { createClaudeProvider, createCodexProvider } from "../native-host/providers.js";
import { handleNativeRequest, validateNativeRequest } from "../native-host/bridge.js";
import {
  HOST_NAME,
  createNativeSession,
  prepareSelectionTranslation,
  translateSelectionStreaming
} from "../extension/service_logic.js";
import { createCacheKey } from "../extension/translation_cache.js";

const claudeResult = (result) => JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: false,
  result
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// A fake claude: waits for its input, then answers with `answer`.
function fakeClaude(answer = "Salut") {
  const calls = [];
  return {
    calls,
    runner(call) {
      calls.push(call);
      return new Promise((resolve) => {
        call.signal.addEventListener("abort", () => {
          call.stopped = true;
          resolve({ ok: false, errorCode: "CANCELLED", message: "cancelled" });
        });
        Promise.resolve(call.input).then((input) => {
          call.received = input;
          call.onStdout?.(`${claudeResult(answer)}\n`);
        });
      });
    }
  };
}

// ---- host: Claude provider ---------------------------------------------------

test("prepare starts claude without text and the next translation uses it", async () => {
  const { calls, runner } = fakeClaude("Bună ziua");
  const provider = createClaudeProvider({ runner });

  assert.equal(provider.prepare({ model: "haiku", effort: "low" }), true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes("--input-format"));
  assert.equal(calls[0].args[calls[0].args.indexOf("--input-format") + 1], "stream-json");
  await tick();
  assert.equal(calls[0].received, undefined, "no text is sent before the translation");

  const result = await provider.translateStream({ text: "Good day", model: "haiku", effort: "low" });
  assert.deepEqual(result, { ok: true, translation: "Bună ziua" });
  assert.equal(calls.length, 1, "no second claude process");
  const line = JSON.parse(calls[0].received);
  assert.equal(line.type, "user");
  assert.equal(line.message.role, "user");
  assert.match(line.message.content, /<text>\nGood day\n<\/text>$/);
});

test("preparing twice with the same settings keeps one process", () => {
  const { calls, runner } = fakeClaude();
  const provider = createClaudeProvider({ runner });
  provider.prepare({ model: "haiku" });
  provider.prepare({ model: "haiku" });
  assert.equal(calls.length, 1);
});

test("a translation with other settings stops the prepared process and starts a fresh one", async () => {
  const { calls, runner } = fakeClaude();
  const provider = createClaudeProvider({ runner });
  provider.prepare({ model: "haiku" });

  const result = await provider.translateStream({ text: "Hi", model: "sonnet" });
  assert.deepEqual(result, { ok: true, translation: "Salut" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].stopped, true);
  assert.equal(calls[1].args.includes("--input-format"), false);
});

test("the prepared process stops when the host closes", () => {
  const { calls, runner } = fakeClaude();
  const host = new AbortController();
  createClaudeProvider({ runner }).prepare({ signal: host.signal });
  host.abort();
  assert.equal(calls[0].stopped, true);
});

test("an unused prepared process stops after the idle limit", async () => {
  const { calls, runner } = fakeClaude();
  createClaudeProvider({ runner, warmIdleMs: 5 }).prepare({});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls[0].stopped, true);
});

test("cancelling a translation stops the prepared process it took over", async () => {
  const calls = [];
  const provider = createClaudeProvider({
    runner(call) {
      calls.push(call);
      return new Promise((resolve) => {
        call.signal.addEventListener("abort", () => {
          call.stopped = true;
          resolve({ ok: false, errorCode: "CANCELLED", message: "cancelled" });
        });
      });
    }
  });
  provider.prepare({});
  const request = new AbortController();
  const pending = provider.translateStream({ text: "Hi", signal: request.signal });
  request.abort();
  assert.equal((await pending).errorCode, "CANCELLED");
  assert.equal(calls[0].stopped, true);
});

// ---- host: bridge ------------------------------------------------------------

test("bridge accepts prepare without text", () => {
  assert.deepEqual(validateNativeRequest({ id: "p", action: "prepare", provider: "claude", model: "haiku" }), {
    id: "p",
    action: "prepare",
    provider: "claude",
    text: "",
    sourceLang: "en",
    targetLang: "ro",
    model: "haiku"
  });
});

test("bridge prepares Claude and does nothing for Codex", async () => {
  const { calls, runner } = fakeClaude();
  const providers = {
    claude: createClaudeProvider({ runner }),
    codex: createCodexProvider({ runner })
  };
  assert.deepEqual(
    await handleNativeRequest({ id: "p1", action: "prepare", provider: "claude" }, { providers }),
    { id: "p1", ok: true, prepared: true }
  );
  assert.deepEqual(
    await handleNativeRequest({ id: "p2", action: "prepare", provider: "codex" }, { providers }),
    { id: "p2", ok: true, prepared: false }
  );
  assert.equal(calls.length, 1);
});

// ---- extension: shared session -----------------------------------------------

function createFakePort() {
  const messageListeners = [];
  const disconnectListeners = [];
  const port = {
    posted: [],
    disconnected: false,
    onMessage: { addListener: (fn) => messageListeners.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
    postMessage(message) {
      port.posted.push(message);
    },
    disconnect() {
      port.disconnected = true;
    },
    emit(message) {
      messageListeners.forEach((fn) => fn(message));
    },
    hostDisconnect() {
      disconnectListeners.forEach((fn) => fn());
    }
  };
  return port;
}

test("prepare and the translation share one native host connection", async () => {
  const ports = [];
  const session = createNativeSession((hostName) => {
    assert.equal(hostName, HOST_NAME);
    const port = createFakePort();
    ports.push(port);
    return port;
  });
  const ids = ["p1", "t1"];
  const idFactory = () => ids.shift();

  assert.equal(
    await prepareSelectionTranslation(
      { type: "PREPARE_TRANSLATION", text: "Good day" },
      { provider: "claude", model: "haiku", effort: "low", session, idFactory }
    ),
    true
  );
  assert.deepEqual(ports[0].posted[0], {
    id: "p1",
    action: "prepare",
    provider: "claude",
    sourceLang: "en",
    targetLang: "ro",
    model: "haiku",
    effort: "low"
  });

  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Good day" },
    { provider: "claude", model: "haiku", effort: "low", session, idFactory, connectNative: () => assert.fail("should reuse the session") }
  );
  await tick();
  ports[0].emit({ id: "p1", ok: true, prepared: true });
  ports[0].emit({ id: "t1", ok: true, translation: "Bună ziua" });

  assert.deepEqual(await pending, { ok: true, translation: "Bună ziua" });
  assert.equal(ports.length, 1);
  assert.equal(ports[0].posted[1].action, "translate");
  assert.equal(ports[0].disconnected, false, "the worker closes it with the page's port");

  session.close();
  assert.equal(ports[0].disconnected, true);
});

test("the session reconnects when the host went away after prepare", async () => {
  const ports = [];
  const session = createNativeSession(() => {
    const port = createFakePort();
    ports.push(port);
    return port;
  });
  await prepareSelectionTranslation({ text: "Hi" }, { provider: "claude", session, idFactory: () => "p" });
  ports[0].hostDisconnect();

  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Hi" },
    { provider: "claude", session, idFactory: () => "t", connectNative: () => assert.fail("unused") }
  );
  await tick();
  ports[1].emit({ id: "t", ok: true, translation: "Salut" });
  assert.deepEqual(await pending, { ok: true, translation: "Salut" });
});

test("prepare is skipped for Codex and for cached selections", async () => {
  const session = { post: () => assert.fail("should not prepare") };
  assert.equal(await prepareSelectionTranslation({ text: "Hi" }, { provider: "codex", session }), false);

  const cache = { get: async (key) => (key === createCacheKey({ provider: "claude", model: "", effort: "", text: "Hi" }) ? "Salut" : null) };
  assert.equal(await prepareSelectionTranslation({ text: "Hi" }, { provider: "claude", cache, session }), false);
});
