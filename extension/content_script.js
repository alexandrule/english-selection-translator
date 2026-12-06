(function installSelectionTranslator() {
  if (globalThis.__selectionTranslatorInstalled) {
    return;
  }
  globalThis.__selectionTranslatorInstalled = true;

  const logic = globalThis.SelectionTranslatorContentLogic || {
    normalizeSelectedText(value) {
      return String(value || "").replace(/\s+/g, " ").trim();
    },
    buildTranslateMessage(selectionText) {
      return {
        type: "TRANSLATE_SELECTION",
        text: String(selectionText || "").replace(/\s+/g, " ").trim()
      };
    },
    getSelectedText(win) {
      const selection = win?.getSelection?.();
      return String(selection?.toString?.() || "").replace(/\s+/g, " ").trim();
    }
  };

  const uiFactory = globalThis.SelectionTranslatorContentUi;
  if (!uiFactory) {
    return;
  }

  const ui = uiFactory.createSelectionTranslatorUi({
    document,
    window,
    chrome,
    logic
  });

  document.addEventListener("mouseup", ui.scheduleSelectionCheck);
  document.addEventListener("keyup", ui.handleKeyUp);
  document.addEventListener("selectionchange", ui.scheduleSelectionCheck);
  document.addEventListener("mousedown", ui.handleDocumentMouseDown);
  // Capture also sees scrolling inside nested containers.
  document.addEventListener("scroll", ui.handleScroll, { capture: true, passive: true });
  window.addEventListener("resize", ui.handleResize);
  chrome.runtime.onMessage.addListener(ui.handleRuntimeMessage);
})();
