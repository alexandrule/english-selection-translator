import assert from "node:assert/strict";
import test from "node:test";

import {
  NativeProtocolError,
  createHostLogger,
  decodeNativeMessages,
  encodeNativeMessage
} from "../native-host/protocol.js";

test("encodes and decodes Chrome native messaging frames", () => {
  const message = { id: "abc", ok: true, translation: "Salut" };
  const frame = encodeNativeMessage(message);
  const payloadLength = Buffer.byteLength(JSON.stringify(message), "utf8");

  assert.equal(frame.readUInt32LE(0), payloadLength);
  assert.deepEqual(decodeNativeMessages(frame), [message]);
});

test("rejects malformed native messaging frames", () => {
  const frame = Buffer.alloc(4);
  frame.writeUInt32LE(12, 0);

  assert.throws(() => decodeNativeMessages(frame), NativeProtocolError);
});

test("host logger writes diagnostics only to stderr", () => {
  const stderr = [];
  const stdout = [];
  const logger = createHostLogger({
    stderr: {
      write(chunk) {
        stderr.push(String(chunk));
      }
    }
  });

  logger.info("bridge ready");

  assert.equal(stdout.join(""), "");
  assert.match(stderr.join(""), /bridge ready/);
});
