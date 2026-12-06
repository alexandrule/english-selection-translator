#!/usr/bin/env node
import { sendToNativeHost } from "./native-client.js";

const args = process.argv.slice(2);
// `explain <provider> <word> [sentence]` asks for word details instead.
const action = args[0] === "explain" ? args.shift() : "translate";
const provider = args.shift() || "codex";
const text = (action === "explain" ? args.shift() : args.join(" ")) || "hello";

try {
  const { elapsedMs, response, stderr } = await sendToNativeHost({
    id: `smoke-${Date.now()}`,
    action,
    provider,
    text,
    ...(action === "explain" ? { sentence: args.join(" ") } : {}),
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
