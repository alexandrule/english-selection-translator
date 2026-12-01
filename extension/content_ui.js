(function attachSelectionTranslatorContentUi(root) {
  const UI_TIMEOUT_MS = 125_000;
  const TRANSLATE_PORT_NAME = "translate-selection";

  function createSelectionTranslatorUi({
    document,
    window,
    chrome,
    logic,
    translateTimeoutMs = UI_TIMEOUT_MS
  }) {
    const elements = {};
    let host;
    let shadow;
    let selectedText = "";
    let requestSerial = 0;
    let pendingUiTimer;
    let activePort = null;

    function updateSelectionUi() {
      selectedText = logic.getSelectedText(window);
      if (!selectedText) {
        hideUi();
        return;
      }

      const rect = getSelectionRect();
      if (!rect) {
        hideUi();
        return;
      }

      showButton(rect);
    }

    function scheduleSelectionCheck() {
      window.setTimeout(updateSelectionUi, 0);
    }

    function handleKeyUp(event) {
      if (event.key === "Escape") {
        hideUi();
        return;
      }
      scheduleSelectionCheck();
    }

    function handleDocumentMouseDown(event) {
      if (!eventTargetsUi(event)) {
        hidePopup();
      }
    }

    function handleRuntimeMessage(message, _sender, sendResponse) {
      if (message?.type === "SHOW_TRANSLATION_PROGRESS") {
        selectedText = logic.normalizeSelectedText(message.originalText || selectedText);
        if (typeof message.text === "string" && message.text) {
          showPopup(message.text, false, { streaming: true });
        }
        sendResponse?.({ ok: true });
        return true;
      }

      if (message?.type !== "SHOW_TRANSLATION_RESULT") {
        return false;
      }

      selectedText = logic.normalizeSelectedText(message.originalText || selectedText);
      cancelPendingRequest();
      if (message.result?.ok) {
        showPopup(message.result.translation || "");
      } else {
        showPopup(message.result?.message || "Translation failed.", true);
        showDiagnostic(message.result?.errorCode);
      }
      sendResponse?.({ ok: true });
      return true;
    }

    function getSelectionRect() {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
        return null;
      }
      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        return null;
      }
      return rect;
    }

    function showButton(rect) {
      ensureButton();
      elements.button.style.left = `${Math.max(8, rect.right - 36)}px`;
      elements.button.style.top = `${Math.max(8, rect.top - 40)}px`;
      elements.button.hidden = false;
    }

    function translateSelection(event) {
      event.preventDefault();
      event.stopPropagation();

      if (!selectedText) {
        return;
      }

      const requestId = startPendingRequest();
      showPopup("Translating...", false, { loading: true });

      if (typeof chrome.runtime.connect === "function") {
        streamTranslation(requestId);
        return;
      }

      chrome.runtime.sendMessage(logic.buildTranslateMessage(selectedText), (response) => {
        if (requestId !== requestSerial) {
          return;
        }
        cancelPendingTimer();

        const error = chrome.runtime.lastError;
        if (error) {
          showPopup("Native translator bridge is unavailable.", true);
          showDiagnostic("NATIVE_HOST_UNAVAILABLE");
          return;
        }

        if (response?.ok) {
          showPopup(response.translation || "");
          return;
        }

        showPopup(response?.message || "Translation failed.", true);
        showDiagnostic(response?.errorCode);
      });
    }

    function streamTranslation(requestId) {
      closePort();
      let port;
      try {
        port = chrome.runtime.connect({ name: TRANSLATE_PORT_NAME });
      } catch {
        showPopup("Native translator bridge is unavailable.", true);
        showDiagnostic("NATIVE_HOST_UNAVAILABLE");
        return;
      }
      activePort = port;
      let finished = false;

      port.onMessage.addListener((message) => {
        if (requestId !== requestSerial) {
          return;
        }
        if (message?.type === "partial" && typeof message.text === "string" && message.text) {
          showPopup(message.text, false, { streaming: true });
          return;
        }
        if (message?.type !== "result") {
          return;
        }

        finished = true;
        cancelPendingTimer();
        closePort(port);
        const response = message.result;
        if (response?.ok) {
          showPopup(response.translation || "");
          return;
        }
        showPopup(response?.message || "Translation failed.", true);
        showDiagnostic(response?.errorCode);
      });

      port.onDisconnect.addListener(() => {
        if (activePort === port) {
          activePort = null;
        }
        if (finished || requestId !== requestSerial) {
          return;
        }
        cancelPendingTimer();
        showPopup("Native translator bridge is unavailable.", true);
        showDiagnostic("NATIVE_HOST_UNAVAILABLE");
      });

      port.postMessage(logic.buildTranslateMessage(selectedText));
    }

    function closePort(port = activePort) {
      if (!port) {
        return;
      }
      if (activePort === port) {
        activePort = null;
      }
      try {
        port.disconnect();
      } catch {
        // Already disconnected.
      }
    }

    function showPopup(text, isError = false, { loading = false, streaming = false } = {}) {
      ensurePopup();

      elements.original.textContent = selectedText;
      elements.result.textContent = text;
      elements.result.dataset.state = loading
        ? "loading"
        : streaming
          ? "streaming"
          : isError
            ? "error"
            : "ok";
      if (elements.diagnostic) {
        elements.diagnostic.textContent = "";
        elements.diagnostic.hidden = true;
      }
      elements.copyButton.disabled = loading || streaming || isError;

      const anchor = getPopupAnchorRect();
      elements.popup.style.left = `${Math.max(8, anchor?.left || 8)}px`;
      elements.popup.style.top = `${Math.max(8, (anchor?.bottom || 8) + 8)}px`;
      elements.popup.hidden = false;
    }

    function handlePopupClick(event) {
      const actionButton = event.target?.closest?.("[data-action]");
      if (!actionButton) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const action = actionButton.dataset.action;
      if (action === "close") {
        hidePopup();
        return;
      }
      if (action === "copy" && !actionButton.disabled) {
        const text = elements.result.textContent;
        window.navigator?.clipboard?.writeText(text);
      }
    }

    function ensureRoot() {
      if (shadow) {
        return shadow;
      }

      host = document.createElement("div");
      host.id = "selection-translator-root";
      host.style.all = "initial";
      host.style.position = "fixed";
      host.style.inset = "0";
      host.style.zIndex = "2147483647";
      host.style.pointerEvents = "none";
      document.documentElement.append(host);

      shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
      const style = document.createElement("style");
      style.textContent = styles();
      shadow.append(style);
      return shadow;
    }

    function ensureButton() {
      if (elements.button) {
        return;
      }

      const rootNode = ensureRoot();
      const button = document.createElement("button");
      button.type = "button";
      button.className = "selection-translator-button";
      button.textContent = "RO";
      button.title = "Translate to Romanian";
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", translateSelection);
      rootNode.append(button);
      elements.button = button;
    }

    function ensurePopup() {
      if (elements.popup) {
        return;
      }

      const rootNode = ensureRoot();
      const popup = document.createElement("section");
      popup.className = "selection-translator-popup";

      const original = document.createElement("div");
      original.className = "selection-translator-original";

      const result = document.createElement("div");
      result.className = "selection-translator-result";

      const diagnostic = document.createElement("div");
      diagnostic.className = "selection-translator-diagnostic";
      diagnostic.hidden = true;

      const actions = document.createElement("div");
      actions.className = "selection-translator-actions";

      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.dataset.action = "copy";
      copyButton.title = "Copy translation";
      copyButton.textContent = "Copy";

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.dataset.action = "close";
      closeButton.title = "Close";
      closeButton.textContent = "Close";

      actions.append(copyButton, closeButton);
      popup.append(original, result, diagnostic, actions);
      popup.addEventListener("mousedown", (event) => {
        if (event.target.closest?.("[data-action]")) {
          return;
        }
        event.preventDefault();
      });
      popup.addEventListener("click", handlePopupClick, true);
      rootNode.append(popup);

      elements.popup = popup;
      elements.original = original;
      elements.result = result;
      elements.diagnostic = diagnostic;
      elements.copyButton = copyButton;
      elements.closeButton = closeButton;
    }

    function showDiagnostic(errorCode) {
      if (!elements.diagnostic || !errorCode) {
        return;
      }

      elements.diagnostic.textContent = `Code: ${errorCode}`;
      elements.diagnostic.hidden = false;
    }

    function getPopupAnchorRect() {
      if (elements.button && !elements.button.hidden) {
        return elements.button.getBoundingClientRect?.();
      }
      return getSelectionRect();
    }

    function eventTargetsUi(event) {
      const path = event.composedPath?.() || [];
      return path.includes(host) || event.target === host;
    }

    function startPendingRequest() {
      requestSerial += 1;
      cancelPendingTimer();
      const requestId = requestSerial;
      pendingUiTimer = window.setTimeout(() => {
        if (requestId === requestSerial) {
          closePort();
          showPopup("Translation timed out.", true);
        }
      }, translateTimeoutMs);
      return requestId;
    }

    function cancelPendingRequest() {
      requestSerial += 1;
      cancelPendingTimer();
      // Closing the port cancels the native host and its CLI process.
      closePort();
    }

    function cancelPendingTimer() {
      if (pendingUiTimer) {
        window.clearTimeout(pendingUiTimer);
        pendingUiTimer = undefined;
      }
    }

    function hideUi() {
      if (elements.button) {
        elements.button.hidden = true;
      }
      hidePopup();
    }

    function hidePopup() {
      cancelPendingRequest();
      if (elements.popup) {
        elements.popup.hidden = true;
      }
    }

    return {
      elements,
      handleDocumentMouseDown,
      handleKeyUp,
      handleRuntimeMessage,
      hidePopup,
      hideUi,
      scheduleSelectionCheck,
      showPopup,
      updateSelectionUi
    };
  }

  function styles() {
    return `
      :host {
        all: initial;
        color-scheme: light;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        letter-spacing: 0;
      }

      *, *::before, *::after {
        box-sizing: border-box;
        font-family: inherit;
        letter-spacing: 0;
      }

      .selection-translator-button {
        position: fixed;
        width: 68px;
        min-width: 68px;
        height: 60px;
        border: 1px solid #0f766e;
        border-radius: 12px;
        background: #0f766e;
        color: #ffffff;
        cursor: pointer;
        font-size: 20px;
        font-weight: 800;
        line-height: 1;
        pointer-events: auto;
        box-shadow: 0 10px 24px rgba(15, 23, 42, 0.24);
        z-index: 2147483647;
      }

      .selection-translator-button:hover {
        background: #115e59;
      }

      .selection-translator-popup {
        position: fixed;
        width: min(720px, calc(100vw - 16px));
        max-width: calc(100vw - 16px);
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        background: #ffffff;
        color: #0f172a;
        overflow: hidden;
        pointer-events: auto;
        box-shadow: 0 18px 44px rgba(15, 23, 42, 0.24);
        z-index: 2147483647;
      }

      .selection-translator-original {
        padding: 14px 24px;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fafc;
        color: #374151;
        font-size: 20px;
        line-height: 1.4;
        max-height: 90px;
        overflow: auto;
      }

      .selection-translator-result {
        min-height: 92px;
        padding: 24px;
        color: #0f172a;
        font-size: 30px;
        line-height: 1.35;
        overflow-wrap: anywhere;
      }

      .selection-translator-result[data-state="error"] {
        color: #b91c1c;
      }

      .selection-translator-result[data-state="loading"] {
        color: #111827;
      }

      .selection-translator-result[data-state="streaming"]::after {
        content: "▍";
        margin-left: 2px;
        color: #0f766e;
        animation: selection-translator-blink 1s steps(2, start) infinite;
      }

      @keyframes selection-translator-blink {
        to {
          visibility: hidden;
        }
      }

      .selection-translator-diagnostic {
        padding: 0 24px 18px;
        color: #64748b;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
        font-size: 14px;
        line-height: 1.4;
        overflow-wrap: anywhere;
      }

      .selection-translator-actions {
        display: flex;
        justify-content: flex-end;
        gap: 14px;
        padding: 16px;
        border-top: 1px solid #e2e8f0;
        background: #f8fafc;
      }

      .selection-translator-actions button {
        min-width: 98px;
        min-height: 56px;
        border: 1px solid #cbd5e1;
        border-radius: 12px;
        background: #ffffff;
        color: #0f172a;
        cursor: pointer;
        font-size: 24px;
        line-height: 1;
        padding: 12px 16px;
      }

      .selection-translator-actions button:hover {
        border-color: #0f766e;
      }

      .selection-translator-actions button:disabled {
        cursor: not-allowed;
        opacity: 0.55;
      }
    `;
  }

  root.SelectionTranslatorContentUi = {
    createSelectionTranslatorUi
  };
})(globalThis);
