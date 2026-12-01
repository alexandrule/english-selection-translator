#!/usr/bin/env node
import { fileURLToPath } from "node:url";

import { handleNativeRequest } from "./bridge.js";
import {
  NativeProtocolError,
  createHostLogger,
  encodeNativeMessage
} from "./protocol.js";

export async function runNativeHost({
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  handleRequest = handleNativeRequest,
  abortController = new AbortController()
} = {}) {
  const logger = createHostLogger({ stderr });
  let buffer = Buffer.alloc(0);
  let processing = Promise.resolve();

  stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    processing = processing.then(processBufferedMessages);
  });

  await new Promise((resolve, reject) => {
    stdin.on("end", () => {
      // Chrome closed the port (popup closed or request replaced): stop any
      // running CLI instead of letting it finish in the background.
      abortController.abort();
      processing.then(resolve, reject);
    });
    stdin.on("error", (error) => {
      abortController.abort();
      reject(error);
    });
  });

  function write(message) {
    try {
      stdout.write(encodeNativeMessage(message));
    } catch (error) {
      logger.error(`Could not write to Chrome: ${error.message}`);
    }
  }

  async function processBufferedMessages() {
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE(0);
      if (length > 1024 * 1024) {
        writeProtocolError(
          new NativeProtocolError("Native message frame is too large.", "FRAME_TOO_LARGE")
        );
        buffer = Buffer.alloc(0);
        return;
      }

      const frameLength = 4 + length;
      if (buffer.length < frameLength) {
        return;
      }

      const payload = buffer.subarray(4, frameLength);
      buffer = buffer.subarray(frameLength);

      let message;
      try {
        message = JSON.parse(payload.toString("utf8"));
      } catch (error) {
        writeProtocolError(
          new NativeProtocolError(`Native message payload is not valid JSON: ${error.message}`)
        );
        continue;
      }

      const response = await handleRequest(message, {
        onPartial: write,
        signal: abortController.signal
      });
      write(response);
    }
  }

  function writeProtocolError(error) {
    logger.error(error.message);
    const errorCode = error instanceof NativeProtocolError ? error.code : "BAD_FRAME";
    write({
      id: null,
      ok: false,
      errorCode,
      message: "Native host received an invalid message."
    });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const abortController = new AbortController();
  // Chrome may close the pipe before we finish writing.
  process.stdout.on("error", () => {});
  process.once("SIGTERM", () => {
    abortController.abort();
    setTimeout(() => process.exit(0), 200).unref();
  });

  runNativeHost({ abortController }).catch((error) => {
    process.stderr.write(`[selection-translator:error] ${error.message}\n`);
    process.stdout.write(encodeNativeMessage({
      id: null,
      ok: false,
      errorCode: "HOST_CRASH",
      message: "Native translation host crashed."
    }));
  });
}
