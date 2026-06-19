const form = document.querySelector("#settings-form");
const provider = document.querySelector("#provider");
const status = document.querySelector("#status");
const diagnosticsButton = document.querySelector("#run-diagnostics");
const diagnosticsOutput = document.querySelector("#diagnostics-output");

chrome.storage.sync.get({ provider: "codex" }, (settings) => {
  provider.value = settings.provider;
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  chrome.storage.sync.set({ provider: provider.value }, () => {
    status.textContent = "Saved";
    window.setTimeout(() => {
      status.textContent = "";
    }, 1500);
  });
});

diagnosticsButton.addEventListener("click", async () => {
  diagnosticsButton.disabled = true;
  diagnosticsOutput.textContent = "1. Pinging service worker...\n";

  try {
    const ping = await sendRuntimeMessageWithTimeout(
      { type: "PING_TRANSLATOR_WORKER" },
      5_000
    );
    appendDiagnostic("Worker ping", ping);

    diagnosticsOutput.textContent += "\n2. Running native bridge test via Chrome...\n";
    const bridge = await sendRuntimeMessageWithTimeout(
      {
        type: "RUN_BRIDGE_DIAGNOSTIC",
        provider: provider.value,
        nativeTimeoutMs: 30_000
      },
      35_000
    );
    appendDiagnostic("Bridge test", bridge);
  } catch (error) {
    appendDiagnostic("Diagnostic failure", {
      ok: false,
      errorCode: error.code || "DIAGNOSTIC_TIMEOUT",
      message: error.message
    });
  } finally {
    diagnosticsButton.disabled = false;
  }
});

function sendRuntimeMessageWithTimeout(message, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      const error = new Error(`No response after ${timeoutMs}ms.`);
      error.code = "DIAGNOSTIC_TIMEOUT";
      reject(error);
    }, timeoutMs);

    chrome.runtime.sendMessage(message, (result) => {
      window.clearTimeout(timer);
      const error = chrome.runtime.lastError;
      if (error) {
        const runtimeError = new Error(error.message);
        runtimeError.code = "RUNTIME_MESSAGE_ERROR";
        reject(runtimeError);
        return;
      }
      resolve(result);
    });
  });
}

function appendDiagnostic(label, value) {
  diagnosticsOutput.textContent += `${label}:\n${JSON.stringify(value, null, 2)}\n`;
}
