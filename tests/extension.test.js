import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

import {
  CONTEXT_MENU_ID,
  DEFAULT_NATIVE_TIMEOUT_MS,
  HOST_NAME,
  createContextMenuProperties,
  createNativeRequest,
  runBridgeDiagnostic,
  translateContextMenuSelection,
  translateSelectionWithNativeHost
} from "../extension/service_logic.js";

async function loadContentLogic() {
  const source = await readFile(
    new URL("../extension/content_logic.js", import.meta.url),
    "utf8"
  );
  const context = vm.createContext({ globalThis: {} });
  vm.runInContext(source, context);
  return context.globalThis.SelectionTranslatorContentLogic;
}

test("content logic sends only selected text", async () => {
  const logic = await loadContentLogic();

  const message = logic.buildTranslateMessage("  Hello world  ", {
    pageTitle: "Private page",
    url: "https://example.com/private"
  });

  assert.equal(message.type, "TRANSLATE_SELECTION");
  assert.equal(message.text, "Hello world");
  assert.doesNotMatch(JSON.stringify(message), /Private page|example\.com/);
});

test("service worker forwards valid translation requests to native host", async () => {
  const sent = [];
  const result = await translateSelectionWithNativeHost(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "claude",
      sendNativeMessage: async (hostName, payload) => {
        sent.push({ hostName, payload });
        return { id: payload.id, ok: true, translation: "Salut" };
      }
    }
  );

  assert.equal(sent[0].hostName, HOST_NAME);
  assert.equal(sent[0].payload.action, "translate");
  assert.equal(sent[0].payload.provider, "claude");
  assert.equal(sent[0].payload.text, "Hello");
  assert.equal(sent[0].payload.sourceLang, "en");
  assert.equal(sent[0].payload.targetLang, "ro");
  assert.deepEqual(result, { ok: true, translation: "Salut" });
});

test("service worker does not forward invalid messages", async () => {
  let called = false;

  const result = await translateSelectionWithNativeHost(
    { type: "NOOP", text: "Hello" },
    {
      provider: "codex",
      sendNativeMessage: async () => {
        called = true;
      }
    }
  );

  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "INVALID_MESSAGE");
});

test("service worker maps native host failures to UI-safe errors", async () => {
  const request = createNativeRequest({ text: "Hello", provider: "codex" });
  const result = await translateSelectionWithNativeHost(
    { type: "TRANSLATE_SELECTION", text: "Hello" },
    {
      provider: "codex",
      idFactory: () => request.id,
      sendNativeMessage: async () => ({
        id: request.id,
        ok: false,
        errorCode: "PROVIDER_TIMEOUT",
        message: "raw provider output from /Users/alex/.local/bin/codex"
      })
    }
  );

  assert.deepEqual(result, {
    ok: false,
    errorCode: "PROVIDER_TIMEOUT",
    message: "Translation provider timed out."
  });
});

test("service worker returns a UI-safe timeout if native host does not answer", async () => {
  const result = await Promise.race([
    translateSelectionWithNativeHost(
      { type: "TRANSLATE_SELECTION", text: "Hello" },
      {
        provider: "codex",
        nativeTimeoutMs: 5,
        sendNativeMessage: async () => new Promise(() => {})
      }
    ),
    new Promise((resolve) => setTimeout(() => resolve("hung"), 50))
  ]);

  assert.deepEqual(result, {
    ok: false,
    errorCode: "NATIVE_HOST_TIMEOUT",
    message: "Translation timed out."
  });
});

test("service worker default timeout allows slow local CLI startup", () => {
  assert.equal(DEFAULT_NATIVE_TIMEOUT_MS, 120_000);
});

test("service worker exposes a selection-only context menu item", () => {
  assert.deepEqual(createContextMenuProperties(), {
    id: CONTEXT_MENU_ID,
    title: "RO: Translate selection to Romanian",
    contexts: ["selection"]
  });
});

test("context menu selection is translated and shown in the page", async () => {
  const nativeCalls = [];
  const tabMessages = [];

  const result = await translateContextMenuSelection(
    {
      menuItemId: CONTEXT_MENU_ID,
      selectionText: "dropouts",
      frameId: 3,
      pageUrl: "https://private.example/page"
    },
    { id: 42 },
    {
      provider: "codex",
      idFactory: () => "ctx-1",
      sendNativeMessage: async (hostName, payload) => {
        nativeCalls.push({ hostName, payload });
        return {
          id: payload.id,
          ok: true,
          translation: "abandonuri"
        };
      },
      sendTabMessage: async (tabId, message, frameId) => {
        tabMessages.push({ tabId, message, frameId });
      }
    }
  );

  assert.equal(result.handled, true);
  assert.equal(nativeCalls[0].hostName, HOST_NAME);
  assert.equal(nativeCalls[0].payload.text, "dropouts");
  assert.doesNotMatch(JSON.stringify(nativeCalls[0].payload), /private\.example/);
  assert.deepEqual(tabMessages, [
    {
      tabId: 42,
      frameId: 3,
      message: {
        type: "SHOW_TRANSLATION_LOADING",
        requestId: "ctx-1",
        originalText: "dropouts"
      }
    },
    {
      tabId: 42,
      frameId: 3,
      message: {
        type: "SHOW_TRANSLATION_RESULT",
        requestId: "ctx-1",
        originalText: "dropouts",
        result: {
          ok: true,
          translation: "abandonuri"
        }
      }
    }
  ]);
});

test("context menu ignores unrelated menu clicks", async () => {
  let called = false;
  const result = await translateContextMenuSelection(
    { menuItemId: "other", selectionText: "Hello" },
    { id: 1 },
    {
      sendNativeMessage: async () => {
        called = true;
      }
    }
  );

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test("bridge diagnostic reports provider success and elapsed time", async () => {
  const diagnostic = await runBridgeDiagnostic({
    provider: "codex",
    now: (() => {
      const values = [1000, 1450];
      return () => values.shift();
    })(),
    sendNativeMessage: async (hostName, payload) => {
      assert.equal(hostName, HOST_NAME);
      assert.equal(payload.text, "hello");
      assert.equal(payload.provider, "codex");
      return {
        id: payload.id,
        ok: true,
        translation: "Bună"
      };
    }
  });

  assert.deepEqual(diagnostic, {
    ok: true,
    provider: "codex",
    elapsedMs: 450,
    translation: "Bună"
  });
});

test("bridge diagnostic reports stable provider failures", async () => {
  const diagnostic = await runBridgeDiagnostic({
    provider: "codex",
    now: () => 1000,
    sendNativeMessage: async () => ({
      id: "diag",
      ok: false,
      errorCode: "PROVIDER_EXIT",
      message: "Provider exited with code 1."
    })
  });

  assert.deepEqual(diagnostic, {
    ok: false,
    provider: "codex",
    elapsedMs: 0,
    errorCode: "PROVIDER_EXIT",
    message: "Translation provider failed."
  });
});

test("bridge diagnostic can use a shorter diagnostic timeout", async () => {
  const diagnostic = await Promise.race([
    runBridgeDiagnostic({
      provider: "codex",
      nativeTimeoutMs: 5,
      sendNativeMessage: async () => new Promise(() => {})
    }),
    new Promise((resolve) => setTimeout(() => resolve("hung"), 50))
  ]);

  assert.equal(diagnostic.ok, false);
  assert.equal(diagnostic.errorCode, "NATIVE_HOST_TIMEOUT");
});
