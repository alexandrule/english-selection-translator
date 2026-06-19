import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveChromeExtensionId,
  nibbleHexToChromeId
} from "../tools/extension-id.js";

test("maps hexadecimal nibbles to Chrome extension ID characters", () => {
  assert.equal(
    nibbleHexToChromeId("0123456789abcdef0123456789abcdef"),
    "abcdefghijklmnopabcdefghijklmnop"
  );
});

test("derives a Chrome extension ID from public key bytes", () => {
  assert.equal(
    deriveChromeExtensionId(Buffer.from("abc", "utf8")),
    "lkhibglpipabmpokebebeanofnkocccd"
  );
});
