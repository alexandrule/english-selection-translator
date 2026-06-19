import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  DEFAULT_PROVIDER_TIMEOUT_MS,
  buildTranslationPrompt,
  createClaudeProvider,
  createCodexProvider,
  runCliCommand
} from "../native-host/providers.js";

function createRecordingRunner(result = { ok: true, stdout: "Salut\n", stderr: "" }) {
  const calls = [];
  return {
    calls,
    async runner(call) {
      calls.push(call);
      return result;
    }
  };
}

test("Codex adapter uses safe argument arrays and a Romanian-only prompt", async () => {
  const { calls, runner } = createRecordingRunner();
  const provider = createCodexProvider({
    command: "/Users/alex/.local/bin/codex",
    runner,
    timeoutMs: 1234
  });

  const result = await provider.translate({
    text: "Hello",
    sourceLang: "en",
    targetLang: "ro"
  });

  assert.deepEqual(result, { ok: true, translation: "Salut" });
  assert.equal(calls[0].command, "/Users/alex/.local/bin/codex");
  assert.deepEqual(calls[0].args, [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--color",
    "never",
    "-"
  ]);
  assert.equal(calls[0].timeoutMs, 1234);
  assert.match(calls[0].input, /Romanian/i);
  assert.match(calls[0].input, /output Romanian only/i);
  assert.match(calls[0].input, /Hello/);
});

test("Claude adapter disables tools and session persistence", async () => {
  const { calls, runner } = createRecordingRunner();
  const provider = createClaudeProvider({
    command: "/Users/alex/.local/bin/claude",
    runner,
    timeoutMs: 2222
  });

  const result = await provider.translate({
    text: "Good morning",
    sourceLang: "en",
    targetLang: "ro"
  });

  assert.deepEqual(result, { ok: true, translation: "Salut" });
  assert.equal(calls[0].command, "/Users/alex/.local/bin/claude");
  assert.deepEqual(calls[0].args, [
    "--safe-mode",
    "-p",
    "--no-session-persistence",
    "--tools",
    "",
    "--output-format",
    "text",
    buildTranslationPrompt({
      text: "Good morning",
      sourceLang: "en",
      targetLang: "ro"
    })
  ]);
  assert.equal(calls[0].timeoutMs, 2222);
});

test("provider adapters return structured errors for non-zero exits", async () => {
  const provider = createCodexProvider({
    runner: async () => ({
      ok: false,
      errorCode: "PROVIDER_EXIT",
      message: "Provider exited with code 1."
    })
  });

  const result = await provider.translate({
    text: "Hello",
    sourceLang: "en",
    targetLang: "ro"
  });

  assert.deepEqual(result, {
    ok: false,
    errorCode: "PROVIDER_EXIT",
    message: "Provider exited with code 1."
  });
});

test("provider default timeout allows slow local CLI startup", async () => {
  const { calls, runner } = createRecordingRunner();
  const provider = createCodexProvider({ runner });

  await provider.translate({
    text: "Hello",
    sourceLang: "en",
    targetLang: "ro"
  });

  assert.equal(calls[0].timeoutMs, DEFAULT_PROVIDER_TIMEOUT_MS);
  assert.equal(DEFAULT_PROVIDER_TIMEOUT_MS, 100_000);
});

test("CLI runner times out and kills the child process", async () => {
  let killedWith;

  const result = await runCliCommand({
    command: "fake-provider",
    args: ["--slow"],
    input: "translate",
    timeoutMs: 5,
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

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "PROVIDER_TIMEOUT");
  assert.equal(killedWith, "SIGTERM");
});
