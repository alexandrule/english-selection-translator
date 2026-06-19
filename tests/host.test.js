import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { runNativeHost } from "../native-host/host.js";
import { decodeNativeMessages, encodeNativeMessage } from "../native-host/protocol.js";

test("native host responds to a complete frame before stdin closes", async () => {
  const stdin = new EventEmitter();
  const writes = [];
  const stdout = {
    write(chunk) {
      writes.push(Buffer.from(chunk));
    }
  };
  const stderr = {
    write() {}
  };

  runNativeHost({
    stdin,
    stdout,
    stderr,
    handleRequest: async (message) => ({
      id: message.id,
      ok: true,
      translation: "salut"
    })
  });

  stdin.emit("data", encodeNativeMessage({
    id: "streamed",
    action: "translate",
    provider: "codex",
    text: "hello"
  }));

  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(writes.length, 1);
  assert.deepEqual(decodeNativeMessages(Buffer.concat(writes)), [
    {
      id: "streamed",
      ok: true,
      translation: "salut"
    }
  ]);
});
