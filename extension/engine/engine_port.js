// Both ends of the connection to the built-in translator.

export const ENGINE_PORT = "translation-engine";
const HOST_PAGE = "engine/engine_host.html";

// The engine's side: answers one request per message.
export function serveEngine(port, engine, onActivity = () => {}) {
  const abort = new AbortController();
  let open = true;
  port.onDisconnect.addListener(() => {
    open = false;
    abort.abort();
  });
  const post = (message) => {
    if (open) {
      onActivity();
      port.postMessage(message);
    }
  };

  port.onMessage.addListener(async ({ id, action, ...request }) => {
    onActivity();
    const onProgress = (progress) => post({ id, type: "progress", ...progress });
    try {
      const run = {
        status: async () => ({ downloaded: await engine.isDownloaded(request.language) }),
        prepare: () => engine.prepare(request.language),
        download: () => engine.download(request.language, onProgress),
        translate: () => engine.translate(request, {
          onProgress,
          onPartial: (text) => post({ id, type: "partial", text }),
          signal: abort.signal
        })
      }[action];
      post({ id, type: "result", ok: true, ...await run() });
    } catch (error) {
      post({
        id,
        type: "result",
        ok: false,
        errorCode: error?.code || "ENGINE_FAILED",
        message: error?.message || ""
      });
    }
  });
}

// The extension's side. Used by the service worker and the extension's pages.
export function createEngineClient({ chrome = globalThis.chrome } = {}) {
  let starting = null;

  async function startHost() {
    const url = chrome.runtime.getURL(HOST_PAGE);
    const running = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [url]
    });
    if (running.length) {
      return;
    }
    try {
      await chrome.offscreen.createDocument({
        url: HOST_PAGE,
        reasons: ["WORKERS"],
        justification: "Runs the offline translator."
      });
    } catch (error) {
      // Another page of the extension was faster.
      if (!/single offscreen/i.test(error?.message || "")) {
        throw error;
      }
    }
  }

  // Resolves with the result; never rejects.
  async function request(message, { onProgress, onPartial, signal } = {}) {
    try {
      starting ||= startHost().finally(() => {
        starting = null;
      });
      await starting;
    } catch (error) {
      return { ok: false, errorCode: "ENGINE_FAILED", message: error?.message || "" };
    }
    if (signal?.aborted) {
      return { ok: false, errorCode: "CANCELLED" };
    }
    return new Promise((resolve) => {
      const port = chrome.runtime.connect({ name: ENGINE_PORT });
      const finish = (result) => {
        signal?.removeEventListener("abort", cancel);
        port.disconnect();
        resolve(result);
      };
      const cancel = () => finish({ ok: false, errorCode: "CANCELLED" });
      signal?.addEventListener("abort", cancel, { once: true });
      port.onMessage.addListener((reply) => {
        if (reply.type === "progress") {
          onProgress?.(reply);
        } else if (reply.type === "partial") {
          onPartial?.(reply.text);
        } else {
          finish(reply);
        }
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        finish({ ok: false, errorCode: "ENGINE_FAILED" });
      });
      port.postMessage({ id: 1, ...message });
    });
  }

  return {
    status: (language) => request({ action: "status", language }),
    prepare: (language) => request({ action: "prepare", language }),
    download: (language, options) => request({ action: "download", language }, options),
    translate: (message, options) => request({ action: "translate", ...message }, options)
  };
}
