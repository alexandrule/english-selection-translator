import assert from "node:assert/strict";
import test from "node:test";

import { explainWordWithNativeHost } from "../extension/service_logic.js";
import { handleNativeRequest } from "../native-host/bridge.js";
import { parseDetails } from "../native-host/explain.js";
import { createClaudeProvider, createCodexProvider } from "../native-host/providers.js";

const details = {
  baseForm: "gain",
  forms: ["gain", "gains"],
  partOfSpeech: "noun",
  meaning: "câștiguri",
  example: "It was a small gain.",
  exampleTranslation: "A fost un câștig mic."
};
const request = {
  id: "1",
  action: "explain",
  provider: "claude",
  text: "gains",
  sentence: "The gains were small."
};

test("reads details from plain and fenced JSON and rejects the rest", () => {
  assert.deepEqual(parseDetails(JSON.stringify(details)), details);
  assert.deepEqual(parseDetails(`\`\`\`json\n${JSON.stringify(details)}\n\`\`\``), details);
  assert.equal(parseDetails("I cannot do that."), null);
  assert.equal(parseDetails('{"baseForm":"gain"}'), null);
  assert.deepEqual(parseDetails(JSON.stringify({ ...details, forms: "gain" })).forms, []);
});

for (const [name, create] of [["claude", createClaudeProvider], ["codex", createCodexProvider]]) {
  test(`${name} explains a word in its sentence through the native host`, async () => {
    const calls = [];
    const provider = create({
      command: name,
      async runner(call) {
        calls.push(call);
        return { ok: true, stdout: JSON.stringify(details) };
      }
    });
    const response = await handleNativeRequest(
      { ...request, provider: name },
      { providers: { [name]: provider } }
    );
    assert.deepEqual(response, { id: "1", ok: true, details });
    assert.match(calls[0].input, /<word>\ngains\n<\/word>\n<sentence>\nThe gains were small\./);
    assert.match([...calls[0].args, calls[0].input].join("\n"), /vocabulary cards/);
  });
}

test("native host reports unreadable details and invalid sentences", async () => {
  const providers = {
    claude: createClaudeProvider({ runner: async () => ({ ok: true, stdout: "Sorry." }) })
  };
  assert.equal(
    (await handleNativeRequest(request, { providers })).errorCode,
    "EXPLAIN_PARSE_FAILED"
  );
  assert.equal(
    (await handleNativeRequest({ ...request, sentence: 5 }, { providers })).errorCode,
    "INVALID_REQUEST"
  );
});

test("the extension asks over a port and maps failures", async () => {
  const run = (reply) => {
    const listeners = [];
    const disconnects = [];
    const posted = [];
    const port = {
      onMessage: { addListener: (fn) => listeners.push(fn) },
      onDisconnect: { addListener: (fn) => disconnects.push(fn) },
      disconnect() {},
      postMessage(message) {
        posted.push(message);
        if (reply) {
          listeners.forEach((fn) => fn({ id: message.id, ...reply }));
        } else {
          disconnects.forEach((fn) => fn());
        }
      }
    };
    return explainWordWithNativeHost(
      { text: "gains", sentence: "The gains were small." },
      { provider: "claude", connectNative: () => port }
    ).then((result) => ({ result, posted }));
  };

  const { result, posted } = await run({ ok: true, details });
  assert.deepEqual(result, { ok: true, details });
  assert.equal(posted[0].action, "explain");
  assert.equal(posted[0].sentence, "The gains were small.");
  assert.equal(
    (await run({ ok: false, errorCode: "EXPLAIN_PARSE_FAILED" })).result.errorCode,
    "EXPLAIN_PARSE_FAILED"
  );
  assert.equal((await run(null)).result.errorCode, "NATIVE_HOST_UNAVAILABLE");
});
