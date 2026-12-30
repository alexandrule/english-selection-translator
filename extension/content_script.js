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

  let languages = { menuLang: "", targetLang: "", uiLanguage: chrome.i18n?.getUILanguage() };
  function setLanguages(changes) {
    languages = { ...languages, ...changes };
    ui.setTargetLanguage(languages.targetLang);
    ui.setMenuLanguage(languages);
  }

  chrome.storage?.sync.get({ menuLang: "", targetLang: "", translateSubtitles: true }, (settings) => {
    if (!chrome.runtime.lastError) {
      setLanguages({ menuLang: settings.menuLang, targetLang: settings.targetLang });
      videoCaptions?.setEnabled(settings.translateSubtitles);
    }
  });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === "sync" && (changes.targetLang || changes.menuLang)) {
      setLanguages({
        ...(changes.targetLang && { targetLang: changes.targetLang.newValue }),
        ...(changes.menuLang && { menuLang: changes.menuLang.newValue })
      });
    }
    if (area === "sync" && changes.translateSubtitles) {
      videoCaptions?.setEnabled(changes.translateSubtitles.newValue !== false);
    }
  });

  function listen() {
    document.addEventListener("mouseup", ui.handleSelectionEvent);
    document.addEventListener("keyup", ui.handleKeyUp);
    document.addEventListener("selectionchange", ui.handleSelectionEvent);
    // Capture, because pages often stop these events.
    document.addEventListener("pointerdown", ui.handlePointerDown, true);
    document.addEventListener("pointerup", ui.handlePointerUp, true);
    document.addEventListener("mousedown", ui.handleDocumentMouseDown);
    // Capture also sees scrolling inside nested containers.
    document.addEventListener("scroll", ui.handleScroll, { capture: true, passive: true });
    document.addEventListener("fullscreenchange", ui.handleFullscreenChange);
    window.addEventListener("resize", ui.handleResize);
    // Zooming with two fingers, or the address bar moving away.
    window.visualViewport?.addEventListener("resize", ui.handleResize);
    window.visualViewport?.addEventListener("scroll", ui.handleResize);
  }
  listen();
  // A page that fills an empty frame with document.write() replaces the whole
  // document and drops all listeners. Adding the same listener twice does nothing.
  new MutationObserver(listen).observe(document, { childList: true });
  chrome.runtime.onMessage.addListener(ui.handleRuntimeMessage);

  // Chrome shows a PDF inside a page that runs this script, but gives it no
  // access to the text. The worker offers the PDF reader instead.
  const isPdf = document.contentType === "application/pdf";
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "IS_PDF") {
      sendResponse(isPdf);
    }
  });
  if (isPdf && window === window.top) {
    chrome.runtime.sendMessage({ type: "PDF_SHOWN" });
  }
})();
