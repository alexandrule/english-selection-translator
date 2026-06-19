#!/usr/bin/env node
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

const HOST_NAME = "com.alex.english_romanian_selection_translator";
const provider = process.argv[2] || "codex";
const text = process.argv.slice(3).join(" ") || "hello";
const launcherPath = path.join(
  os.homedir(),
  "Library/Application Support/Google/Chrome/NativeMessagingHosts",
  `${HOST_NAME}.sh`
);

const request = Buffer.from(JSON.stringify({
  id: `smoke-${Date.now()}`,
  action: "translate",
  provider,
  text,
  sourceLang: "en",
  targetLang: "ro"
}));
const frame = Buffer.alloc(4 + request.length);
frame.writeUInt32LE(request.length, 0);
request.copy(frame, 4);

const startedAt = Date.now();
const host = spawn(launcherPath);
let stdout = Buffer.alloc(0);
let stderr = "";

host.stdout.on("data", (chunk) => {
  stdout = Buffer.concat([stdout, chunk]);
});
host.stderr.on("data", (chunk) => {
  stderr += chunk;
});
host.on("close", (code) => {
  if (stderr.trim()) {
    process.stderr.write(`${stderr.trim()}\n`);
  }
  if (code !== 0) {
    process.stderr.write(`Native host exited with code ${code}.\n`);
    process.exitCode = code || 1;
    return;
  }
  if (stdout.length < 4) {
    process.stderr.write("Native host returned no framed response.\n");
    process.exitCode = 1;
    return;
  }

  const length = stdout.readUInt32LE(0);
  const response = JSON.parse(stdout.subarray(4, 4 + length).toString("utf8"));
  process.stdout.write(`${JSON.stringify({
    elapsedMs: Date.now() - startedAt,
    response
  }, null, 2)}\n`);
});
host.stdin.end(frame);
