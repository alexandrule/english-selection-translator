import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

export const HOST_NAME = "com.alex.english_romanian_selection_translator";
export const LAUNCHER_PATH = path.join(
  os.homedir(),
  "Library/Application Support/Google/Chrome/NativeMessagingHosts",
  `${HOST_NAME}.sh`
);

// Sends one framed request to the registered native host, the same way Chrome
// does. stdin stays open until the final response arrives, because the host
// treats a closed stdin as "Chrome disconnected" and cancels the translation.
//
// With `prepare`, that request goes first on the same connection (as the
// extension does when the RO button appears) and the timing starts when
// `request` is sent, prepareWaitMs later.
export function sendToNativeHost(request, {
  launcherPath = LAUNCHER_PATH,
  onPartial,
  prepare = null,
  prepareWaitMs = 1_000
} = {}) {
  return new Promise((resolve, reject) => {
    let startedAt = Date.now();
    const host = spawn(launcherPath);
    let buffer = Buffer.alloc(0);
    let stderr = "";
    let response;
    let firstPartialMs = null;
    let finishedAt;

    host.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const length = buffer.readUInt32LE(0);
        if (buffer.length < 4 + length) {
          return;
        }
        const message = JSON.parse(buffer.subarray(4, 4 + length).toString("utf8"));
        buffer = buffer.subarray(4 + length);

        if (message?.type === "partial") {
          firstPartialMs ??= Date.now() - startedAt;
          onPartial?.(message.text);
          continue;
        }
        if (prepare && message?.id === prepare.id) {
          continue;
        }
        response = message;
        finishedAt = Date.now();
        host.stdin.end();
      }
    });
    host.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    host.on("error", reject);
    host.on("close", (code) => {
      if (!response) {
        reject(new Error(`Native host exited with code ${code} without a response. ${stderr.trim()}`));
        return;
      }
      resolve({
        elapsedMs: finishedAt - startedAt,
        firstPartialMs,
        response,
        stderr: stderr.trim()
      });
    });
    if (!prepare) {
      host.stdin.write(encodeFrame(request));
      return;
    }
    host.stdin.write(encodeFrame(prepare));
    setTimeout(() => {
      startedAt = Date.now();
      host.stdin.write(encodeFrame(request));
    }, prepareWaitMs);
  });
}

function encodeFrame(message) {
  const payload = Buffer.from(JSON.stringify(message));
  const frame = Buffer.alloc(4 + payload.length);
  frame.writeUInt32LE(payload.length, 0);
  payload.copy(frame, 4);
  return frame;
}
