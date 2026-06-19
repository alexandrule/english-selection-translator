#!/usr/bin/env node
import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOST_NAME = "com.alex.english_romanian_selection_translator";

export function buildNativeHostManifest({ extensionId, launcherPath }) {
  return {
    name: HOST_NAME,
    description: "English to Romanian Selection Translator native host",
    path: launcherPath,
    type: "stdio",
    allowed_origins: [`chrome-extension://${extensionId}/`]
  };
}

export function buildLauncherScript({
  nodePath,
  hostPath,
  codexPath,
  claudePath,
  pathPrefix = defaultCliPath()
}) {
  const lines = [
    "#!/bin/sh",
    `export PATH=${shellQuote(pathPrefix)}:$${"{PATH:-}"}`
  ];

  if (codexPath) {
    lines.push(`export SELECTION_TRANSLATOR_CODEX=${shellQuote(codexPath)}`);
  }
  if (claudePath) {
    lines.push(`export SELECTION_TRANSLATOR_CLAUDE=${shellQuote(claudePath)}`);
  }

  lines.push(`exec ${shellQuote(nodePath)} ${shellQuote(hostPath)}`, "");
  return lines.join("\n");
}

export async function installNativeHost({
  extensionId,
  nodePath = process.execPath,
  hostPath = fileURLToPath(new URL("./host.js", import.meta.url)),
  manifestDir = path.join(
    os.homedir(),
    "Library/Application Support/Google/Chrome/NativeMessagingHosts"
  )
}) {
  if (!/^[a-p]{32}$/.test(extensionId || "")) {
    throw new Error("Chrome extension ID must be 32 characters from a-p.");
  }

  const manifestPath = path.join(manifestDir, `${HOST_NAME}.json`);
  const launcherPath = path.join(manifestDir, `${HOST_NAME}.sh`);
  const manifest = buildNativeHostManifest({ extensionId, launcherPath });
  const launcher = buildLauncherScript({
    nodePath,
    hostPath,
    codexPath: findExecutable("codex"),
    claudePath: findExecutable("claude")
  });

  await mkdir(manifestDir, { recursive: true });
  await writeFile(launcherPath, launcher, "utf8");
  await chmod(launcherPath, 0o755);
  await chmod(hostPath, 0o755);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  return {
    manifestPath,
    launcherPath,
    nodePath,
    hostPath
  };
}

async function main() {
  const extensionId = process.argv[2];
  if (!/^[a-p]{32}$/.test(extensionId || "")) {
    process.stderr.write(
      "Usage: node native-host/install-macos.js <chrome-extension-id>\n"
    );
    process.exitCode = 1;
    return;
  }

  const result = await installNativeHost({ extensionId });
  process.stdout.write(
    [
      "Installed native messaging host:",
      result.manifestPath,
      `Launcher: ${result.launcherPath}`,
      `Node: ${result.nodePath}`
    ].join("\n") + "\n"
  );
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function defaultCliPath() {
  return [
    path.join(os.homedir(), ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin"
  ].join(":");
}

function findExecutable(name, envPath = process.env.PATH || "") {
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) {
      continue;
    }
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  const fallback = path.join(os.homedir(), ".local/bin", name);
  return existsSync(fallback) ? fallback : undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}
