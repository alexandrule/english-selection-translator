#!/usr/bin/env node
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync
} from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_MANIFEST_PATH = path.join(PROJECT_ROOT, "extension", "manifest.json");
const DEFAULT_PRIVATE_KEY_PATH = path.join(PROJECT_ROOT, ".chrome-extension-key.pem");

const HEX_TO_CHROME_ID = new Map(
  "0123456789abcdef"
    .split("")
    .map((hex, index) => [hex, String.fromCharCode("a".charCodeAt(0) + index)])
);

export function nibbleHexToChromeId(hex) {
  const normalized = String(hex).toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(normalized)) {
    throw new Error("Chrome extension ID input must be exactly 32 hexadecimal characters.");
  }

  return normalized
    .split("")
    .map((char) => HEX_TO_CHROME_ID.get(char))
    .join("");
}

export function deriveChromeExtensionId(publicKeyDer) {
  const hash = createHash("sha256").update(publicKeyDer).digest("hex");
  return nibbleHexToChromeId(hash.slice(0, 32));
}

export async function ensureChromeExtensionIdentity({
  manifestPath = DEFAULT_MANIFEST_PATH,
  privateKeyPath = DEFAULT_PRIVATE_KEY_PATH
} = {}) {
  const privateKeyPem = existsSync(privateKeyPath)
    ? await readFile(privateKeyPath, "utf8")
    : await createPrivateKeyFile(privateKeyPath);

  const privateKey = createPrivateKey(privateKeyPem);
  const publicKeyDer = createPublicKey(privateKey).export({
    type: "spki",
    format: "der"
  });
  const publicKeyBase64 = publicKeyDer.toString("base64");
  const extensionId = deriveChromeExtensionId(publicKeyDer);

  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.key = publicKeyBase64;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  return {
    extensionId,
    manifestPath,
    privateKeyPath
  };
}

async function createPrivateKeyFile(privateKeyPath) {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: {
      type: "pkcs8",
      format: "pem"
    },
    publicKeyEncoding: {
      type: "spki",
      format: "der"
    }
  });

  await mkdir(path.dirname(privateKeyPath), { recursive: true });
  await writeFile(privateKeyPath, privateKey, { encoding: "utf8", mode: 0o600 });
  return privateKey;
}

async function main() {
  const identity = await ensureChromeExtensionIdentity();
  process.stdout.write(
    [
      `Chrome extension ID: ${identity.extensionId}`,
      `Manifest updated: ${identity.manifestPath}`,
      `Private key: ${identity.privateKeyPath}`
    ].join("\n") + "\n"
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}
