#!/usr/bin/env node
import { sendToNativeHost } from "./native-client.js";

const provider = process.argv[2] || "codex";
const text = process.argv.slice(3).join(" ") || "hello";

try {
  const { elapsedMs, response, stderr } = await sendToNativeHost({
    id: `smoke-${Date.now()}`,
    action: "translate",
    provider,
    text,
    sourceLang: "en",
    targetLang: "ro"
  });
  if (stderr) {
    process.stderr.write(`${stderr}\n`);
  }
  process.stdout.write(`${JSON.stringify({ elapsedMs, response }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
