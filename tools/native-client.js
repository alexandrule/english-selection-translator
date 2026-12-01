import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

export const HOST_NAME = "com.alex.english_romanian_selection_translator";
export const LAUNCHER_PATH = path.join(
  os.homedir(),
  "Library/Application Support/Google/Chrome/NativeMessagingHosts",
  `${HOST_NAME}.sh`
);

// Sends one framed request to the registered native host, the same way Chrome does.
export function sendToNativeHost(request, { launcherPath = LAUNCHER_PATH } = {}) {
  const payload = Buffer.from(JSON.stringify(request));
  const frame = Buffer.alloc(4 + payload.length);
  frame.writeUInt32LE(payload.length, 0);
  payload.copy(frame, 4);

  return new Promise((resolve, reject) => {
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
    host.on("error", reject);
    host.on("close", (code) => {
      const elapsedMs = Date.now() - startedAt;
      if (code !== 0) {
        reject(new Error(`Native host exited with code ${code}. ${stderr.trim()}`));
        return;
      }
      if (stdout.length < 4) {
        reject(new Error(`Native host returned no framed response. ${stderr.trim()}`));
        return;
      }
      const length = stdout.readUInt32LE(0);
      const response = JSON.parse(stdout.subarray(4, 4 + length).toString("utf8"));
      resolve({ elapsedMs, response, stderr: stderr.trim() });
    });
    host.stdin.end(frame);
  });
}
