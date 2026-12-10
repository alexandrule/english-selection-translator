import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  createClaudeProvider,
  createClaudeStreamParser,
  createCodexProvider,
  createCodexStreamParser,
  createLineSplitter,
  runCliCommand
} from "../native-host/providers.js";
import { handleNativeRequest, validateNativeRequest } from "../native-host/bridge.js";
import { runNativeHost } from "../native-host/host.js";
import { decodeNativeMessages, encodeNativeMessage } from "../native-host/protocol.js";
import {
  CONTEXT_MENU_ID,
  HOST_NAME,
  translateContextMenuSelection,
  translateSelectionStreaming
} from "../extension/service_logic.js";

const claudeDelta = (text) => JSON.stringify({
  type: "stream_event",
  event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }
});
const claudeResult = (result, isError = false) => JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: isError,
  result
});

// ---- parsers -------------------------------------------------------------

test("line splitter joins lines split across chunks", () => {
  const lines = [];
  const splitter = createLineSplitter((line) => lines.push(line));
  splitter.push('{"a":');
  splitter.push('1}\n{"b":2}\n\n{"c"');
  splitter.push(":3}");
  splitter.flush();
  assert.deepEqual(lines, ['{"a":1}', '{"b":2}', '{"c":3}']);
});

test("Claude stream parser accumulates text deltas and prefers the final result", () => {
  const parser = createClaudeStreamParser();
  assert.equal(parser.push(JSON.stringify({ type: "system", subtype: "init" })), null);
  assert.equal(parser.push(claudeDelta("Bună ")), "Bună ");
  assert.equal(parser.push(claudeDelta("dimineața")), "Bună dimineața");
  assert.equal(parser.push(JSON.stringify({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } }
  })), null);
  assert.equal(parser.push("not json"), null);
  parser.push(claudeResult("Bună dimineața."));
  assert.deepEqual(parser.result(), { ok: true, translation: "Bună dimineața." });
});

test("Claude stream parser reports provider errors instead of their text", () => {
  const parser = createClaudeStreamParser();
  parser.push(claudeResult("Authentication error", true));
  assert.deepEqual(parser.result(), {
    ok: false,
    errorCode: "PROVIDER_ERROR",
    message: "Authentication error"
  });
});

test("stream parsers report STREAM_PARSE_FAILED when no text was found", () => {
  assert.equal(createClaudeStreamParser().result().errorCode, "STREAM_PARSE_FAILED");
  assert.equal(createCodexStreamParser().result().errorCode, "STREAM_PARSE_FAILED");
});

test("Codex stream parser reads agent_message items", () => {
  const parser = createCodexStreamParser();
  assert.equal(parser.push(JSON.stringify({ type: "thread.started" })), null);
  assert.equal(parser.push(JSON.stringify({
    type: "item.completed",
    item: { type: "reasoning", text: "thinking" }
  })), null);
  assert.equal(parser.push(JSON.stringify({
    type: "item.updated",
    item: { type: "agent_message", text: "Comitetul" }
  })), "Comitetul");
  assert.equal(parser.push(JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", text: "Comitetul a amânat." }
  })), "Comitetul a amânat.");
  assert.deepEqual(parser.result(), { ok: true, translation: "Comitetul a amânat." });
});

test("Codex stream parser handles legacy delta events and failures", () => {
  const legacy = createCodexStreamParser();
  assert.equal(legacy.push(JSON.stringify({ msg: { type: "agent_message_delta", delta: "Sa" } })), "Sa");
  assert.equal(legacy.push(JSON.stringify({ msg: { type: "agent_message_delta", delta: "lut" } })), "Salut");
  legacy.push(JSON.stringify({ msg: { type: "agent_message", message: "Salut!" } }));
  assert.deepEqual(legacy.result(), { ok: true, translation: "Salut!" });

  const failed = createCodexStreamParser();
  failed.push(JSON.stringify({ type: "turn.failed", error: { message: "model rejected effort" } }));
  assert.deepEqual(failed.result(), {
    ok: false,
    errorCode: "PROVIDER_ERROR",
    message: "model rejected effort"
  });
});

// ---- providers -----------------------------------------------------------

function streamingRunner(chunks, final = { ok: true, stdout: "", stderr: "" }) {
  const calls = [];
  return {
    calls,
    async runner(call) {
      calls.push(call);
      for (const chunk of chunks) {
        call.onStdout?.(chunk);
      }
      return final;
    }
  };
}

test("Claude streaming uses stream-json with partial messages and reports partials", async () => {
  const { calls, runner } = streamingRunner([
    `${claudeDelta("Bună")}\n${claudeDelta(" ziua")}`,
    `\n${claudeResult("Bună ziua")}\n`
  ]);
  const partials = [];
  const result = await createClaudeProvider({ runner }).translateStream({
    text: "Good day",
    model: "haiku",
    onPartial: (text) => partials.push(text)
  });

  assert.deepEqual(result, { ok: true, translation: "Bună ziua" });
  assert.deepEqual(partials, ["Bună", "Bună ziua"]);
  const args = calls[0].args;
  assert.deepEqual(args.slice(args.indexOf("--output-format"), args.indexOf("--output-format") + 4), [
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages"
  ]);
  assert.match(calls[0].input, /<text>\nGood day\n<\/text>$/);
});

test("Codex streaming adds --json before the stdin marker", async () => {
  const { calls, runner } = streamingRunner([
    `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Salut" } })}\n`
  ]);
  const result = await createCodexProvider({ runner }).translateStream({ text: "Hello" });

  assert.deepEqual(result, { ok: true, translation: "Salut" });
  assert.deepEqual(calls[0].args.slice(-2), ["--json", "-"]);
});

// A CLI that reports its answer and then keeps running until it is stopped.
function lingeringRunner(lines) {
  const calls = [];
  return {
    calls,
    runner(call) {
      calls.push(call);
      return new Promise((resolve) => {
        call.signal.addEventListener("abort", () => {
          call.stopped = true;
          resolve({ ok: false, errorCode: "CANCELLED", message: "Translation was cancelled." });
        });
        for (const line of lines) {
          call.onStdout?.(`${line}\n`);
        }
      });
    }
  };
}

test("Claude streaming finishes on the result event without waiting for the CLI to exit", async () => {
  const { calls, runner } = lingeringRunner([claudeDelta("Bună"), claudeResult("Bună ziua")]);
  const result = await createClaudeProvider({ runner }).translateStream({ text: "Good day" });

  assert.deepEqual(result, { ok: true, translation: "Bună ziua" });
  assert.equal(calls[0].stopped, true);
});

test("Claude streaming returns an error result without waiting for the CLI to exit", async () => {
  const { calls, runner } = lingeringRunner([claudeResult("Rate limited", true)]);
  const result = await createClaudeProvider({ runner }).translateStream({ text: "Hi" });

  assert.deepEqual(result, { ok: false, errorCode: "PROVIDER_ERROR", message: "Rate limited" });
  assert.equal(calls[0].stopped, true);
});

test("Codex streaming finishes on turn.completed without waiting for the CLI to exit", async () => {
  const { calls, runner } = lingeringRunner([
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Salut" } }),
    JSON.stringify({ type: "turn.completed", usage: {} })
  ]);
  const result = await createCodexProvider({ runner }).translateStream({ text: "Hello" });

  assert.deepEqual(result, { ok: true, translation: "Salut" });
  assert.equal(calls[0].stopped, true);
});

test("streaming still stops the CLI when the caller cancels before the answer", async () => {
  const controller = new AbortController();
  const { calls, runner } = lingeringRunner([claudeDelta("Bu")]);
  const pending = createClaudeProvider({ runner }).translateStream({
    text: "Hi",
    signal: controller.signal
  });
  controller.abort();

  assert.equal((await pending).errorCode, "CANCELLED");
  assert.equal(calls[0].stopped, true);
});

test("streaming returns the CLI failure when the process fails", async () => {
  const { runner } = streamingRunner([claudeDelta("Bu")], {
    ok: false,
    errorCode: "PROVIDER_EXIT",
    message: "boom"
  });
  const result = await createClaudeProvider({ runner }).translateStream({ text: "Hi" });
  assert.deepEqual(result, { ok: false, errorCode: "PROVIDER_EXIT", message: "boom" });
});

test("streaming reports the provider's own error instead of unrelated stderr when the process fails", async () => {
  const { runner } = streamingRunner(
    [
      `${JSON.stringify({ type: "turn.started" })}\n`,
      `${JSON.stringify({ type: "turn.failed", error: { message: "Unsupported value: 'minimal'" } })}\n`
    ],
    {
      ok: false,
      errorCode: "PROVIDER_EXIT",
      message: "ERROR rmcp::transport::worker: worker quit with fatal"
    }
  );
  const result = await createCodexProvider({ runner }).translateStream({ text: "Hi" });
  assert.deepEqual(result, {
    ok: false,
    errorCode: "PROVIDER_ERROR",
    message: "Unsupported value: 'minimal'"
  });
});

test("default Codex effort is accepted by current Codex models and by the bridge", async () => {
  const { DEFAULT_SETTINGS, EFFORT_OPTIONS } = await import("../extension/settings.js");
  const { SUPPORTED_EFFORTS } = await import("../native-host/bridge.js");
  assert.equal(DEFAULT_SETTINGS.codexEffort, "low");
  for (const effort of EFFORT_OPTIONS.codex) {
    assert.ok(SUPPORTED_EFFORTS.codex.has(effort), `bridge rejects ${effort}`);
  }
  assert.ok(EFFORT_OPTIONS.codex.includes("none"));
});

test("CLI runner kills the child when the request is cancelled", async () => {
  let killedWith;
  const controller = new AbortController();
  const pending = runCliCommand({
    command: "fake",
    signal: controller.signal,
    spawn() {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { end() {} };
      child.kill = (signal) => {
        killedWith = signal;
      };
      return child;
    }
  });

  controller.abort();
  const result = await pending;
  assert.equal(result.errorCode, "CANCELLED");
  assert.equal(killedWith, "SIGTERM");
});

// ---- bridge and host -------------------------------------------------------

test("bridge sends partial frames tagged with the request id when streaming", async () => {
  const frames = [];
  const response = await handleNativeRequest(
    { id: "s1", action: "translate", provider: "claude", text: "Hi", stream: true },
    {
      providers: {
        claude: {
          async translate() {
            throw new Error("should stream");
          },
          async translateStream({ onPartial }) {
            onPartial("Sa");
            onPartial("Salut");
            return { ok: true, translation: "Salut" };
          }
        }
      },
      onPartial: (frame) => frames.push(frame)
    }
  );

  assert.deepEqual(frames, [
    { id: "s1", type: "partial", text: "Sa" },
    { id: "s1", type: "partial", text: "Salut" }
  ]);
  assert.deepEqual(response, { id: "s1", ok: true, translation: "Salut" });
});

test("bridge uses the one-shot path when stream is not requested", async () => {
  let used;
  await handleNativeRequest(
    { id: "s2", action: "translate", provider: "codex", text: "Hi" },
    {
      providers: {
        codex: {
          async translate() {
            used = "translate";
            return { ok: true, translation: "Salut" };
          },
          async translateStream() {
            used = "stream";
            return { ok: true, translation: "Salut" };
          }
        }
      },
      onPartial() {}
    }
  );
  assert.equal(used, "translate");
});

test("bridge rejects a non-boolean stream flag", () => {
  assert.throws(
    () => validateNativeRequest({ id: "x", action: "translate", provider: "codex", text: "Hi", stream: "yes" }),
    (error) => error.errorCode === "INVALID_REQUEST"
  );
});

test("native host writes partial frames before the final response", async () => {
  const stdin = new EventEmitter();
  const writes = [];
  runNativeHost({
    stdin,
    stdout: { write: (chunk) => writes.push(Buffer.from(chunk)) },
    stderr: { write() {} },
    handleRequest: async (message, { onPartial }) => {
      onPartial({ id: message.id, type: "partial", text: "Sa" });
      return { id: message.id, ok: true, translation: "Salut" };
    }
  });

  stdin.emit("data", encodeNativeMessage({ id: "h1", action: "translate" }));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(decodeNativeMessages(Buffer.concat(writes)), [
    { id: "h1", type: "partial", text: "Sa" },
    { id: "h1", ok: true, translation: "Salut" }
  ]);
});

test("native host aborts running requests when Chrome closes stdin", async () => {
  const stdin = new EventEmitter();
  let signal;
  const done = runNativeHost({
    stdin,
    stdout: { write() {} },
    stderr: { write() {} },
    handleRequest: (_message, options) => {
      signal = options.signal;
      return new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve({ id: "h2", ok: false, errorCode: "CANCELLED" }));
      });
    }
  });

  stdin.emit("data", encodeNativeMessage({ id: "h2", action: "translate" }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  stdin.emit("end");
  await done;

  assert.equal(signal.aborted, true);
});

// ---- service worker --------------------------------------------------------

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

function createMemoryCache() {
  const map = new Map();
  return {
    map,
    async get(key) {
      return map.get(key) ?? null;
    },
    async set(key, value) {
      map.set(key, value);
    }
  };
}

test("streaming relays partial text and returns the final translation", async () => {
  const port = createFakePort();
  const partials = [];
  const cache = createMemoryCache();
  let connectedTo;

  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: " Good morning " },
    {
      provider: "claude",
      model: "haiku",
      effort: "low",
      cache,
      idFactory: () => "r1",
      connectNative(hostName) {
        connectedTo = hostName;
        return port;
      },
      sendNativeMessage: async () => {
        throw new Error("one-shot should not be used");
      },
      onPartial: (text) => partials.push(text)
    }
  );

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(connectedTo, HOST_NAME);
  assert.deepEqual(port.posted[0], {
    id: "r1",
    action: "translate",
    provider: "claude",
    text: "Good morning",
    sourceLang: "en",
    targetLang: "ro",
    model: "haiku",
    effort: "low",
    stream: true
  });

  port.emit({ id: "other", type: "partial", text: "ignored" });
  port.emit({ id: "r1", type: "partial", text: "Bună" });
  port.emit({ id: "r1", type: "partial", text: "Bună dimineața" });
  port.emit({ id: "r1", ok: true, translation: "Bună dimineața" });

  assert.deepEqual(await pending, { ok: true, translation: "Bună dimineața" });
  assert.deepEqual(partials, ["Bună", "Bună dimineața"]);
  assert.equal(port.disconnected, true);
  assert.equal(cache.map.size, 1);
});

test("streaming returns cached translations without connecting", async () => {
  const cache = createMemoryCache();
  const options = {
    provider: "codex",
    cache,
    connectNative() {
      throw new Error("should not connect");
    }
  };
  const { createCacheKey } = await import("../extension/translation_cache.js");
  cache.map.set(createCacheKey({ provider: "codex", model: "", effort: "", text: "Hello" }), "Salut");

  const result = await translateSelectionStreaming({ type: "TRANSLATE_SELECTION", text: "Hello" }, options);
  assert.deepEqual(result, { ok: true, translation: "Salut", cached: true });
});

test("streaming falls back to one-shot when the port fails before any text", async () => {
  const port = createFakePort();
  let oneShotRequest;

  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "codex",
      connectNative: () => port,
      sendNativeMessage: async (_hostName, request) => {
        oneShotRequest = request;
        return { id: request.id, ok: true, translation: "Salut" };
      }
    }
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  port.hostDisconnect();

  assert.deepEqual(await pending, { ok: true, translation: "Salut" });
  assert.equal(Object.hasOwn(oneShotRequest, "stream"), false);
});

test("streaming falls back to one-shot when the host cannot read the stream", async () => {
  const port = createFakePort();
  let oneShotCalls = 0;

  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "codex",
      idFactory: () => "r2",
      connectNative: () => port,
      sendNativeMessage: async (_hostName, request) => {
        oneShotCalls += 1;
        return { id: request.id, ok: true, translation: "Salut" };
      }
    }
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  port.emit({ id: "r2", ok: false, errorCode: "STREAM_PARSE_FAILED", message: "x" });

  assert.deepEqual(await pending, { ok: true, translation: "Salut" });
  assert.equal(oneShotCalls, 1);
});

test("streaming reports an error if the host dies after text arrived", async () => {
  const port = createFakePort();
  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "claude",
      idFactory: () => "r3",
      connectNative: () => port,
      sendNativeMessage: async () => {
        throw new Error("one-shot should not be used");
      }
    }
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  port.emit({ id: "r3", type: "partial", text: "Sa" });
  port.hostDisconnect();

  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "NATIVE_HOST_UNAVAILABLE");
});

test("cancelling a streaming translation disconnects the native port", async () => {
  const port = createFakePort();
  const controller = new AbortController();
  const pending = translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "claude",
      connectNative: () => port,
      signal: controller.signal
    }
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  controller.abort();

  const result = await pending;
  assert.equal(result.errorCode, "CANCELLED");
  assert.equal(port.disconnected, true);
});

test("streaming times out and disconnects", async () => {
  const port = createFakePort();
  const result = await translateSelectionStreaming(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    { provider: "claude", nativeTimeoutMs: 5, connectNative: () => port }
  );
  assert.equal(result.errorCode, "NATIVE_HOST_TIMEOUT");
  assert.equal(port.disconnected, true);
});

test("context menu streams progress to the page before the final result", async () => {
  const port = createFakePort();
  const tabMessages = [];

  const pending = translateContextMenuSelection(
    { menuItemId: CONTEXT_MENU_ID, selectionText: "gains" },
    { id: 7 },
    {
      provider: "claude",
      idFactory: () => "ctx",
      connectNative: () => port,
      sendTabMessage: async (tabId, message) => tabMessages.push({ tabId, message })
    }
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  port.emit({ id: "ctx", type: "partial", text: "câști" });
  port.emit({ id: "ctx", ok: true, translation: "câștiguri" });
  await pending;

  assert.deepEqual(tabMessages.map((entry) => entry.message.type), [
    "SHOW_TRANSLATION_LOADING",
    "SHOW_TRANSLATION_PROGRESS",
    "SHOW_TRANSLATION_RESULT"
  ]);
  assert.equal(tabMessages[1].message.text, "câști");
  assert.equal(tabMessages[2].message.result.translation, "câștiguri");
});
