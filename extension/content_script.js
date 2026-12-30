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

  const videoCaptions = globalThis.SelectionTranslatorVideo?.createVideoCaptions({
    document,
    window,
    chrome,
    logic,
    ui
  });

  chrome.storage?.sync.get({ targetLang: "ro", translateSubtitles: true }, (settings) => {
    if (!chrome.runtime.lastError) {
      ui.setTargetLanguage(settings.targetLang);
      videoCaptions?.setEnabled(settings.translateSubtitles);
    }
  });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.targetLang) {
      ui.setTargetLanguage(changes.targetLang.newValue);
    }
    if (area === "sync" && changes.translateSubtitles) {
      videoCaptions?.setEnabled(changes.translateSubtitles.newValue !== false);
    }
  });

  document.addEventListener("mouseup", ui.handleSelectionEvent);
  document.addEventListener("keyup", ui.handleKeyUp);
  document.addEventListener("selectionchange", ui.handleSelectionEvent);
  document.addEventListener("mousedown", ui.handleDocumentMouseDown);
  // Capture also sees scrolling inside nested containers.
  document.addEventListener("scroll", ui.handleScroll, { capture: true, passive: true });
  document.addEventListener("fullscreenchange", ui.handleFullscreenChange);
  window.addEventListener("resize", ui.handleResize);
  chrome.runtime.onMessage.addListener(ui.handleRuntimeMessage);
})();
