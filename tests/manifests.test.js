import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createManifest } from "../tools/manifests.js";

const source = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));

test("Firefox gets a background page instead of a service worker", () => {
  const manifest = createManifest(source, "firefox");
  assert.deepEqual(manifest.background, { scripts: ["service_worker.js"], type: "module" });
  assert.equal(manifest.permissions.includes("offscreen"), false);
  assert.equal("key" in manifest, false);
  assert.ok(manifest.browser_specific_settings.gecko.id);
  assert.deepEqual(manifest.content_scripts, source.content_scripts);
  assert.equal(createManifest(source, "chrome"), source);
});
