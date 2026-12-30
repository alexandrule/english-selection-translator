// Packs the extension for each browser: dist/<browser>/ to load by hand, and a
// zip to upload to its store. Usage: node tools/build.js
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { createManifest } from "./manifests.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = JSON.parse(await readFile(`${root}/extension/manifest.json`, "utf8"));

await rm(`${root}/dist`, { recursive: true, force: true });
await mkdir(`${root}/dist`);
for (const browser of ["chrome", "firefox", "safari"]) {
  const folder = `${root}/dist/${browser}`;
  await cp(`${root}/extension`, folder, { recursive: true });
  if (existsSync(`${root}/tools/${browser}`)) {
    await cp(`${root}/tools/${browser}`, folder, { recursive: true });
  }
  const manifest = createManifest(source, browser);
  await writeFile(`${folder}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  const archive = `${root}/dist/selection-translator-${browser}-${manifest.version}.zip`;
  execFileSync("zip", ["-qr", "-X", archive, "."], { cwd: folder });
  console.log(archive);
}
