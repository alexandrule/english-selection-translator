(function attachSelectionTranslatorContentUi(root) {
  const { getLanguage, setLanguage, t } = root.SelectionTranslatorMessages;
  const UI_TIMEOUT_MS = 125_000;
  const TRANSLATE_PORT_NAME = "translate-selection";
  const VIEWPORT_MARGIN = 8;
  const ANCHOR_GAP = 8;
  const BUTTON_WIDTH = 68;
  const BUTTON_HEIGHT = 60;
  // Touch screens: phones show the handles of a selection below it, and their
  // own menu above it.
  const HANDLES_HEIGHT = 32;
  const MENU_HEIGHT = 64;
  // Dragging a handle changes the selection many times.
  const TOUCH_SETTLE_MS = 250;
  // A long press selects after about half a second.
  const LONG_PRESS_MS = 2000;
  const PHONE_WIDTH = 600;
  const SHEET_HEIGHT = 0.6;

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
    // Port opened when the RO button appears, so the worker can start the
    // translator before the click. The translation then uses it.
    let preparedPort = null;
    let preparedText = "";
    // Context menu request this page is still showing; others are ignored.
    let contextRequestId = null;
    // The selected page range, kept so the UI can follow it while scrolling.
    let anchorRange = null;
    // The open shadow root the user last selected in. The document does not
    // show what is selected inside.
    let selectionRoot = null;
    const page = {
      getSelection() {
        const root = selectionRoot?.isConnected ? selectionRoot : null;
        const inside = root?.getSelection?.();
        return inside && String(inside) ? inside : getComposedSelection(root) || window.getSelection();
      }
    };
    // Safari has no getSelection() on shadow roots, but tells the range inside.
    function getComposedSelection(root) {
      const [part] = root && !root.getSelection
        ? window.getSelection()?.getComposedRanges?.({ shadowRoots: [root] }) || []
        : [];
      if (!part || part.collapsed || !root.contains(part.startContainer)) {
        return null;
      }
      const range = document.createRange();
      range.setStart(part.startContainer, part.startOffset);
      range.setEnd(part.endContainer, part.endOffset);
      return {
        rangeCount: 1,
        anchorNode: range.startContainer,
        getRangeAt: () => range,
        toString: () => String(range)
      };
    }
    let popupSide = null;
    // Page selection when the popup opened.
    let popupPageText = "";
    // Sentence around the selection when the popup opened.
    let popupSentence = "";
    let popupSentenceStart = 0;
    // The popup sentence in the target language, from the built-in translator.
    let sentenceTranslation = "";
    let targetLang = "ro";
    // Ignores a save that finishes after the popup moved on.
    let saveSerial = 0;
    // The word last looked up among the saved words, and what was found.
    let lookedUpText = null;
    let savedWord = null;
    // True after a mousedown in the popup: the document selection may now be
    // inside the popup and says nothing about the page.
    let selectingInPopup = false;
    // The word of a video caption the popup is open for. The page selection
    // plays no part then.
    let captionWord = null;
    // The last press on the page: with a finger or pen, and when.
    let touched = false;
    let pressedAt = -Infinity;
    let selectionTimer = null;
    let scrollFrame = null;
    const offsets = new Map();

    // After the extension is updated, pages keep the old script without it.
    function extensionGone() {
      return !chrome.runtime?.id;
    }

    function updateSelectionUi() {
      if (extensionGone()) {
        hideUi();
        return;
      }
      if (selectingInPopup || captionWord) {
        return;
      }

      const pageText = logic.getSelectedText(page);
      if (!pageText) {
        hideUi();
        return;
      }

      if (isPopupOpen()) {
        if (pageText === popupPageText) {
          return;
        }
        hidePopup();
      }

      selectedText = pageText;
      anchorRange = getSelectionRange();
      if (!anchorRange) {
        // Text fields have no selection rectangle to attach the button to.
        hideUi();
        return;
      }

      showButton();
      prepareTranslation();
    }

    function prepareTranslation() {
      if (typeof chrome.runtime.connect !== "function") {
        return;
      }
      if (!preparedPort) {
        let port;
        try {
          port = chrome.runtime.connect({ name: TRANSLATE_PORT_NAME });
        } catch {
          return;
        }
        preparedPort = port;
        preparedText = "";
        port.onDisconnect.addListener(() => {
          if (preparedPort === port) {
            preparedPort = null;
          }
        });
      }
      if (preparedText === selectedText) {
        return;
      }
      preparedText = selectedText;
      try {
        preparedPort.postMessage({ type: "PREPARE_TRANSLATION", text: selectedText });
      } catch {
        closePreparedPort();
      }
    }

    function takePreparedPort() {
      const port = preparedPort;
      preparedPort = null;
      return port;
    }

    // Closing it stops the translator the worker started for this selection.
    function closePreparedPort() {
      closePort(takePreparedPort());
    }

    function scheduleSelectionCheck() {
      window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(updateSelectionUi, touched ? TOUCH_SETTLE_MS : 0);
    }

    // Page scripts can select text and send events too. Only a person's input
    // may bring up the button, because that already starts the translator.
    function handleSelectionEvent(event) {
      // Browsers mark selectionchange as trusted even when a script caused it.
      const byUser = event.type === "selectionchange"
        ? window.navigator?.userActivation?.isActive ||
          // A long press does not count as an activation.
          (touched && Date.now() - pressedAt < LONG_PRESS_MS)
        : event.isTrusted;
      rememberRoot(event);
      if (byUser || isButtonVisible() || isPopupOpen()) {
        scheduleSelectionCheck();
      }
    }

    function handleKeyUp(event) {
      if (!event.isTrusted) {
        return;
      }
      if (event.key === "Escape") {
        hideUi();
        return;
      }
      rememberRoot(event);
      scheduleSelectionCheck();
    }

    function rememberRoot(event) {
      if (event.type !== "selectionchange" && !eventTargetsUi(event)) {
        const root = event.composedPath?.()[0]?.getRootNode?.();
        selectionRoot = root?.host ? root : null;
      }
    }

    function handlePointerDown(event) {
      if (event.isTrusted) {
        touched = event.pointerType !== "mouse";
        pressedAt = Date.now();
      }
    }

    // A tap next to the popup. Not every phone browser sends a mousedown for
    // it, and none sends this when the finger scrolls or selects.
    function handlePointerUp(event) {
      if (event.isTrusted && event.pointerType !== "mouse" && !eventTargetsUi(event)) {
        hidePopup();
      }
    }

    function handleDocumentMouseDown(event) {
      if (event.isTrusted && !eventTargetsUi(event)) {
        hidePopup();
      }
    }

    function handleRuntimeMessage(message, _sender, sendResponse) {
      if (message?.type === "SHOW_TRANSLATION_LOADING") {
        // In a PDF, Chrome's text still has the hyphens of the line ends.
        selectedText = (logic.readsPdf && logic.getSelectedText(page)) ||
          logic.normalizeSelectedText(message.originalText || selectedText);
        closePort();
        startPendingRequest();
        contextRequestId = message.requestId ?? null;
        showPopup(t("Translating..."), false, { loading: true });
        sendResponse?.({ ok: true, text: selectedText, ...getContext() });
        return true;
      }

      if (
        (message?.type === "SHOW_TRANSLATION_PROGRESS" ||
          message?.type === "SHOW_TRANSLATION_DOWNLOAD" ||
          message?.type === "SHOW_TRANSLATION_RESULT") &&
        message.requestId !== undefined &&
        message.requestId !== contextRequestId
      ) {
        // The popup was closed or reused for another translation.
        sendResponse?.({ ok: true });
        return true;
      }

      if (message?.type === "SHOW_TRANSLATION_PROGRESS") {
        selectedText = logic.normalizeSelectedText(message.originalText || selectedText);
        if (typeof message.text === "string" && message.text) {
          showPopup(message.text, false, { streaming: true });
        }
        sendResponse?.({ ok: true });
        return true;
      }

      if (message?.type === "SHOW_TRANSLATION_DOWNLOAD") {
        showDownload(message);
        sendResponse?.({ ok: true });
        return true;
      }

      if (message?.type !== "SHOW_TRANSLATION_RESULT") {
        return false;
      }

      selectedText = logic.normalizeSelectedText(message.originalText || selectedText);
      cancelPendingRequest();
      if (message.result?.ok) {
        showResult(message.result);
      } else {
        showPopup(t(message.result?.message || "Translation failed."), true);
        showDiagnostic(message.result?.errorCode);
      }
      sendResponse?.({ ok: true });
      return true;
    }

    function getSelectionRange() {
      const selection = page.getSelection();
      if (!selection || selection.rangeCount === 0) {
        return null;
      }
      const range = selection.getRangeAt(0);
      return getRangeRect(range) ? range.cloneRange?.() || range : null;
    }

    function getRangeRect(range) {
      const rect = range?.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        return null;
      }
      return rect;
    }

    // The part of the page on screen. Inside a frame a touch screen does not
    // tell which part that is, so there it is the whole frame.
    function getView() {
      const visual = window.visualViewport;
      if (visual && window.top === window && isTouchScreen()) {
        return {
          left: visual.offsetLeft,
          top: visual.offsetTop,
          width: visual.width,
          height: visual.height,
          scale: visual.scale,
          isVisual: true
        };
      }
      // The host covers the viewport without scrollbars.
      const rect = host?.getBoundingClientRect?.();
      return {
        left: 0,
        top: 0,
        width: rect?.width || window.innerWidth || Infinity,
        height: rect?.height || window.innerHeight || Infinity,
        scale: 1
      };
    }

    function showButton() {
      ensureButton();
      if (elements.button.hidden || !host.isConnected || host.parentNode !== findParent()) {
        raiseHost();
      }
      elements.button.hidden = false;
      placeButton();
    }

    function placeButton() {
      const rect = getRangeRect(anchorRange);
      if (!rect) {
        return;
      }
      const view = getView();
      const unit = setScale(elements.button, view);
      const width = BUTTON_WIDTH * unit;
      const height = BUTTON_HEIGHT * unit;
      const above = rect.top - (ANCHOR_GAP + (touched ? MENU_HEIGHT : 0)) * unit - height;
      const below = rect.bottom + (touched ? HANDLES_HEIGHT : ANCHOR_GAP) * unit;
      const fitsBelow = below + height <= view.top + view.height - VIEWPORT_MARGIN * unit;
      const fitsAbove = above >= view.top + VIEWPORT_MARGIN * unit;
      const isBelow = touched ? fitsBelow || !fitsAbove : !fitsAbove;
      moveTo(
        elements.button,
        rect,
        clamp((touched ? (rect.left + rect.right) / 2 : rect.right) - width / 2, view.left, view.width - width, unit),
        clamp(isBelow ? below : above, view.top, view.height - height, unit)
      );
    }

    function placePopup() {
      const rect = getRangeRect(anchorRange);
      const view = getView();
      const isPhone = isTouchScreen() && view.width * view.scale < PHONE_WIDTH;
      elements.popup.classList?.toggle("selection-translator-phone", isPhone);
      const unit = setScale(elements.popup, view);
      if (isPhone && view.isVisual) {
        placeSheet(rect, view);
        return;
      }
      delete elements.popup.dataset.sheet;
      elements.popup.style.width = "";
      elements.popup.style.maxHeight = "";
      if (!rect && offsets.has(elements.popup)) {
        // The page removed the selected text: stay where we are.
        return;
      }
      const size = elements.popup.getBoundingClientRect?.() || { width: 0, height: 0 };
      const anchor = rect || { left: 0, top: 0, bottom: 0 };
      const positions = {
        below: anchor.bottom + ANCHOR_GAP * unit,
        above: anchor.top - ANCHOR_GAP * unit - size.height
      };
      const fits = {
        below: positions.below + size.height <= view.top + view.height - VIEWPORT_MARGIN * unit,
        above: positions.above >= view.top + VIEWPORT_MARGIN * unit
      };
      // Keep the current side while it fits, so streamed text does not make
      // the popup jump back and forth.
      if (!popupSide || !fits[popupSide]) {
        // Video captions are mostly near the bottom, above the player's controls.
        const sides = captionWord ? ["above", "below"] : ["below", "above"];
        popupSide = sides.find((side) => fits[side]) || popupSide || "below";
      }

      const anchorVisible = anchor.bottom >= view.top && anchor.top <= view.top + view.height;
      const top = positions[popupSide];
      moveTo(
        elements.popup,
        anchor,
        clamp(anchor.left, view.left, view.width - size.width, unit),
        // Text scrolled out of view takes the popup with it.
        anchorVisible ? clamp(top, view.top, view.height - size.height, unit) : top
      );
    }

    // On a phone the popup is as wide as the screen and stays at its bottom, or
    // at its top when the selected text is in the lower half.
    function placeSheet(rect, { left, top, width, height, scale }) {
      const { popup } = elements;
      popupSide ??= rect && (rect.top + rect.bottom) / 2 > top + height / 2 ? "top" : "bottom";
      popup.dataset.sheet = popupSide;
      popup.style.width = `${width * scale}px`;
      popup.style.maxHeight = `${height * scale * SHEET_HEIGHT}px`;
      popup.style.left = `${left}px`;
      popup.style.top = `${popupSide === "top" ? top : top + height - popup.getBoundingClientRect().height}px`;
      offsets.delete(popup);
    }

    // Pages made for computers are shown shrunk on phones, and people zoom. The
    // UI keeps its size. Returns the size of one of its pixels on the page.
    function setScale(element, { scale }) {
      element.style.transform = scale === 1 ? "" : `scale(${1 / scale})`;
      return 1 / scale;
    }

    function isTouchScreen() {
      return Boolean(window.matchMedia?.("(pointer: coarse)").matches);
    }

    function clamp(value, start, size, unit) {
      const margin = VIEWPORT_MARGIN * unit;
      return Math.max(start + margin, Math.min(value, start + size - margin));
    }

    function moveTo(element, anchor, left, top) {
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
      offsets.set(element, { left: left - anchor.left, top: top - anchor.top });
    }

    // Moves the UI together with the selected text.
    function followAnchor() {
      const rect = getRangeRect(anchorRange);
      if (!rect) {
        return;
      }
      for (const [element, offset] of offsets) {
        element.style.left = `${rect.left + offset.left}px`;
        element.style.top = `${rect.top + offset.top}px`;
      }
    }

    function handleScroll() {
      if (scrollFrame !== null || (!isPopupOpen() && !isButtonVisible())) {
        return;
      }
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = null;
        followAnchor();
      });
    }

    function handleResize() {
      if (isPopupOpen()) {
        placePopup();
      }
      if (isButtonVisible()) {
        placeButton();
      }
    }

    function isPopupOpen() {
      return Boolean(elements.popup && !elements.popup.hidden);
    }

    function isButtonVisible() {
      return Boolean(elements.button && !elements.button.hidden);
    }

    function translateSelection(event) {
      if (!event.isTrusted) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      if (!selectedText) {
        return;
      }

      startTranslation(takePreparedPort());
    }

    // Opens the popup for a word of a video caption, which the user clicked.
    // `anchor` gives its place, as a range does. `onClose` runs once the popup
    // closes, not when it moves on to another word.
    function showWord(word) {
      captionWord = null;
      hideUi();
      captionWord = word;
      selectedText = word.text;
      startTranslation();
    }

    function startTranslation(prepared = null) {
      if (extensionGone()) {
        // Closing the popup also tells a video caption that its word is done.
        closePort(prepared);
        hideUi();
        return;
      }
      const requestId = startPendingRequest();
      contextRequestId = null;
      showPopup(t("Translating..."), false, { loading: true });

      if (typeof chrome.runtime.connect === "function") {
        streamTranslation(requestId, prepared);
        return;
      }

      chrome.runtime.sendMessage(buildRequest(), (response) => {
        if (requestId !== requestSerial) {
          return;
        }
        cancelPendingTimer();

        const error = chrome.runtime.lastError;
        if (error) {
          showPopup(t("Native translator bridge is unavailable."), true);
          showDiagnostic("NATIVE_HOST_UNAVAILABLE");
          return;
        }

        if (response?.ok) {
          showResult(response);
          return;
        }

        showPopup(t(response?.message || "Translation failed."), true);
        showDiagnostic(response?.errorCode);
      });
    }

    function streamTranslation(requestId, prepared = null) {
      closePort();
      let port = prepared;
      try {
        port ??= chrome.runtime.connect({ name: TRANSLATE_PORT_NAME });
      } catch {
        showPopup(t("Native translator bridge is unavailable."), true);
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
        if (message?.type === "download") {
          showDownload(message);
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
          showResult(response);
          return;
        }
        showPopup(t(response?.message || "Translation failed."), true);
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
        showPopup(t("Native translator bridge is unavailable."), true);
        showDiagnostic("NATIVE_HOST_UNAVAILABLE");
      });

      port.postMessage(buildRequest());
    }

    // The built-in translator uses the sentence to pick the right meaning. The
    // other providers are not sent it.
    function buildRequest() {
      return { ...logic.buildTranslateMessage(selectedText), ...getContext() };
    }

    function getContext() {
      const sentence = getSentenceToSave();
      return sentence ? { sentence, start: popupSentenceStart } : {};
    }

    function showResult({ translation = "", sentence }) {
      showPopup(translation);
      if (sentence?.text) {
        sentenceTranslation = sentence.text;
        elements.sentence.replaceChildren(...highlightParts(sentence));
        elements.sentenceBox.hidden = false;
        placePopup();
      }
    }

    function highlightParts({ text, parts = [] }) {
      const nodes = [];
      let position = 0;
      for (const { start, end } of parts) {
        const mark = document.createElement("mark");
        mark.textContent = text.slice(start, end);
        nodes.push(text.slice(position, start), mark);
        position = end;
      }
      return [...nodes, text.slice(position)];
    }

    // The first translation waits for the language; slow connections need long.
    function showDownload({ loaded, total }) {
      restartTimeout();
      const megabytes = (bytes) => (bytes / 1e6).toFixed(0);
      showPopup(
        t("Getting {language} ready, only this once: {loaded} of {total} MB", {
          language: getLanguageName(),
          loaded: megabytes(loaded),
          total: megabytes(total)
        }),
        false,
        { loading: true }
      );
    }

    function getLanguageName() {
      return new Intl.DisplayNames([getLanguage()], { type: "language" }).of(targetLang);
    }

    function setTargetLanguage(language) {
      targetLang = language || "ro";
      labelButton();
    }

    // See pickLanguage in messages.js.
    function setMenuLanguage(settings) {
      setLanguage(settings);
      labelButton();
      labelPopup();
    }

    function labelButton() {
      if (elements.button) {
        elements.button.textContent = targetLang.split("-")[0].toUpperCase();
        elements.button.title = t("Translate to {language}", { language: getLanguageName() });
      }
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
      if (!isPopupOpen()) {
        openPopup();
      }

      if (loading) {
        setTextLocked(true);
      }
      elements.original.textContent = selectedText;
      elements.result.textContent = text;
      elements.result.lang = loading || isError ? getLanguage() : targetLang;
      sentenceTranslation = "";
      elements.sentenceBox.hidden = true;
      // Screen readers skip the locked text.
      elements.popup.ariaLabel = `${selectedText}: ${text}`;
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
      if (lookedUpText !== selectedText) {
        findSavedWord();
      }
      resetSaveButton(loading || streaming || isError);
      placePopup();
    }

    // Even in a closed shadow root the page can search text with window.find()
    // and then read what it selected. Inert text is left out of both, so it
    // stays inert until the user presses on it to select some.
    function setTextLocked(locked) {
      for (const element of [
        elements.original, elements.savedNote, elements.result, elements.sentence
      ]) {
        element.inert = locked;
      }
    }

    function openPopup() {
      setTextLocked(true);
      if (captionWord) {
        anchorRange = captionWord.anchor;
        popupPageText = "";
      } else {
        anchorRange = getSelectionRange() || (isButtonVisible() ? anchorRange : null);
        popupPageText = logic.getSelectedText(page);
      }
      const { sentence, start } = captionWord ||
        (logic.canSaveWord?.(popupPageText) ? readSentence() : { sentence: "", start: 0 });
      popupSentence = sentence;
      popupSentenceStart = start;
      popupSide = null;
      offsets.delete(elements.popup);
      elements.popup.hidden = false;
      raiseHost();
      if (elements.button) {
        elements.button.hidden = true;
      }
      closePreparedPort();
    }

    function readSentence() {
      try {
        return logic.findSentence(anchorRange, window);
      } catch {
        // The sentence is a bonus; never block the translation for it.
        return { sentence: "", start: 0 };
      }
    }

    function resetSaveButton(disabled) {
      saveSerial += 1;
      elements.copyButton.textContent = t("Copy");
      elements.saveButton.hidden = !logic.canSaveWord?.(selectedText);
      // Another form of the word may still deserve its own card: "left" and "leave".
      elements.saveNewButton.hidden = !savedWord || savedWord.exact !== false;
      setSaveButton(t("Save separately"), disabled, elements.saveNewButton);
      if (!savedWord) {
        setSaveButton(t("Save"), disabled);
      } else if (getSentenceToSave() && !savedWord.hasSentence) {
        setSaveButton(t("Add sentence"), disabled);
      } else {
        setSaveButton(t("Already saved"), true);
      }
    }

    // Text translated from inside the popup is not part of the sentence.
    function getSentenceToSave() {
      return popupSentence.includes(selectedText) ? popupSentence : "";
    }

    function findSavedWord() {
      const text = selectedText;
      lookedUpText = text;
      savedWord = null;
      elements.savedNote.hidden = true;
      if (!logic.canSaveWord?.(text)) {
        return;
      }
      try {
        chrome.runtime.sendMessage({
          type: "FIND_WORD",
          word: text,
          sentence: getSentenceToSave()
        }, (response) => {
          if (chrome.runtime.lastError || !response?.saved || lookedUpText !== text) {
            return;
          }
          savedWord = response.saved;
          const label = savedWord.exact === false
            ? t("Already saved as {word}", { word: savedWord.word })
            : t("Already saved");
          elements.savedNote.textContent =
            `${label} · ${savedWord.translation} · ${savedWord.due}`;
          elements.savedNote.hidden = false;
          // Leave the button alone once a save has started.
          if (elements.saveButton.textContent === t("Save")) {
            resetSaveButton(elements.result.dataset.state !== "ok");
          }
          placePopup();
        });
      } catch {
        // The extension was reloaded; saving reports the problem.
      }
    }

    function setSaveButton(label, disabled, button = elements.saveButton) {
      button.textContent = label;
      button.disabled = disabled;
    }

    function saveWord(button) {
      const isNew = button === elements.saveNewButton;
      const otherButton = isNew ? elements.saveButton : elements.saveNewButton;
      const otherWasDisabled = otherButton.disabled;
      saveSerial += 1;
      const serial = saveSerial;
      const finish = (response) => {
        if (serial !== saveSerial) {
          return;
        }
        if (response?.ok) {
          const labels = { added: t("Saved"), updated: t("Sentence added") };
          setSaveButton(labels[response.status] || t("Already saved"), true, button);
        } else {
          setSaveButton(t("Retry save"), false, button);
          otherButton.disabled = otherWasDisabled;
        }
      };

      setSaveButton(t("Saving..."), true, button);
      otherButton.disabled = true;
      try {
        chrome.runtime.sendMessage({
          type: "SAVE_WORD",
          ...(savedWord && !isNew ? { wordId: savedWord.id } : {}),
          word: selectedText,
          translation: elements.result.textContent,
          sentence: getSentenceToSave(),
          sentenceTranslation,
          // The PDF reader sets the address of its PDF.
          url: logic.pageAddress ?? (window.location?.href || ""),
          title: document.title || ""
        }, (response) => finish(chrome.runtime.lastError ? null : response));
      } catch {
        // The extension was reloaded while this page stayed open.
        finish(null);
      }
    }

    function handlePopupClick(event) {
      if (!event.isTrusted) {
        return;
      }
      const actionButton = event.target?.closest?.("[data-action]");
      if (!actionButton) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const action = actionButton.dataset.action;
      if (action === "close") {
        hidePopup();
        scheduleSelectionCheck();
        return;
      }
      if ((action === "save" || action === "save-new") && !actionButton.disabled) {
        saveWord(actionButton);
        return;
      }
      if (action === "open-reader") {
        if (extensionGone()) {
          hideUi();
          return;
        }
        chrome.runtime.sendMessage({ type: "OPEN_PDF" });
        return;
      }
      if (action === "copy" && !actionButton.disabled) {
        copyTranslation();
      }
    }

    async function copyTranslation() {
      const text = elements.result.textContent;
      const serial = saveSerial;
      let copied = true;
      try {
        await window.navigator.clipboard.writeText(text);
      } catch {
        // Not available on pages without https and in many frames.
        copied = copyWithEvent(text);
      }
      if (serial === saveSerial) {
        elements.copyButton.textContent = copied ? t("Copied") : t("Could not copy");
      }
    }

    function copyWithEvent(text) {
      let copied = false;
      const fill = (event) => {
        // The page must not see what is copied.
        event.stopImmediatePropagation();
        event.preventDefault();
        event.clipboardData.setData("text/plain", text);
        copied = true;
      };
      window.addEventListener("copy", fill, true);
      try {
        document.execCommand("copy");
      } finally {
        window.removeEventListener("copy", fill, true);
      }
      return copied;
    }

    function ensureRoot() {
      if (shadow) {
        return shadow;
      }

      host = document.createElement("div");
      host.id = "selection-translator-root";
      // Important, so that no style of the page can hide or move it.
      host.style.cssText = Object.entries({
        all: "initial",
        display: "block",
        position: "fixed",
        inset: "0",
        "z-index": "2147483647",
        "pointer-events": "none"
      }).map(([name, value]) => `${name}: ${value} !important;`).join(" ");
      host.popover = "manual";
      for (const type of [
        "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend",
        "click", "dblclick", "wheel", "keydown"
      ]) {
        host.addEventListener(type, keepFromPlayer, { passive: true });
      }

      // Closed: the page must not reach the buttons or read the translation.
      shadow = host.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent = styles();
      shadow.append(style);
      raiseHost();
      return shadow;
    }

    // Puts the UI above everything else on the page: in the browser's top layer,
    // like dialogs and full-screen videos. There, only what is inside a modal
    // dialog or the full-screen element reacts to the mouse, so the UI moves in.
    // The page may also have removed it.
    function raiseHost() {
      if (!host) {
        return;
      }
      const parent = findParent();
      if (host.parentNode !== parent || !host.isConnected) {
        parent.append(host);
      }
      try {
        // Again each time, because the last one shown is on top.
        host.hidePopover();
        host.showPopover();
      } catch {
        // Then it is a normal part of the page with the highest z-index.
      }
      closeDialog();
      if (isFullScreenAlone() && isPopupOpen()) {
        elements.dialog.showModal();
      }
    }

    function findParent() {
      const full = isFullScreenAlone() ? null : document.fullscreenElement;
      return findDialog() || full || document.documentElement;
    }

    // A full-screen video or frame cannot hold the UI.
    function isFullScreenAlone() {
      return /^(VIDEO|IFRAME)$/.test(document.fullscreenElement?.nodeName);
    }

    // The modal dialog that holds the selected text or the video.
    function findDialog() {
      let node = captionWord ? captionWord.video : page.getSelection()?.anchorNode;
      while (node) {
        if (node.nodeName === "DIALOG" && node.matches(":modal")) {
          return node;
        }
        node = node.parentNode || node.host;
      }
      return null;
    }

    function closeDialog() {
      if (elements.dialog?.open) {
        elements.dialog.close();
      }
    }

    // Inside a player or dialog, its handlers would take these as their own.
    function keepFromPlayer(event) {
      if (host.parentNode !== document.documentElement) {
        event.stopPropagation();
      }
    }

    function ensureButton() {
      if (elements.button) {
        return;
      }

      const rootNode = ensureRoot();
      const button = document.createElement("button");
      button.type = "button";
      button.hidden = true;
      button.className = "selection-translator-button";
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", translateSelection);
      // A tap would first clear the selection.
      button.addEventListener("touchend", (event) => {
        const { clientX, clientY } = event.changedTouches[0];
        if (shadow.elementFromPoint(clientX, clientY) === button) {
          translateSelection(event);
        }
      }, { passive: false });
      rootNode.append(button);
      elements.button = button;
      labelButton();
    }

    function ensurePopup() {
      if (elements.popup) {
        return;
      }

      const rootNode = ensureRoot();
      const popup = document.createElement("section");
      popup.className = "selection-translator-popup";
      popup.role = "region";
      popup.hidden = true;

      // The boxes scroll, because locked text cannot be scrolled itself.
      const originalBox = document.createElement("div");
      originalBox.className = "selection-translator-original-box";
      const original = document.createElement("div");
      original.className = "selection-translator-original";

      const savedNote = document.createElement("div");
      savedNote.className = "selection-translator-saved";
      savedNote.hidden = true;

      const resultBox = document.createElement("div");
      resultBox.className = "selection-translator-result-box";
      const result = document.createElement("div");
      result.className = "selection-translator-result";
      result.dir = "auto";

      const sentenceBox = document.createElement("div");
      sentenceBox.className = "selection-translator-sentence-box";
      sentenceBox.hidden = true;
      const sentence = document.createElement("div");
      sentence.className = "selection-translator-sentence";
      sentence.dir = "auto";

      const diagnostic = document.createElement("div");
      diagnostic.className = "selection-translator-diagnostic";
      diagnostic.hidden = true;

      const actions = document.createElement("div");
      actions.className = "selection-translator-actions";

      const saveButton = document.createElement("button");
      saveButton.type = "button";
      saveButton.dataset.action = "save";

      const saveNewButton = document.createElement("button");
      saveNewButton.type = "button";
      saveNewButton.dataset.action = "save-new";
      saveNewButton.hidden = true;

      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.dataset.action = "copy";

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.dataset.action = "close";

      let readerButton = null;
      if (document.contentType === "application/pdf") {
        // Chrome's viewer lets only the right-click menu see selected text.
        readerButton = document.createElement("button");
        readerButton.type = "button";
        readerButton.dataset.action = "open-reader";
        actions.append(readerButton);
      }
      actions.append(saveNewButton, saveButton, copyButton, closeButton);
      originalBox.append(original);
      resultBox.append(result);
      sentenceBox.append(sentence);
      popup.append(originalBox, savedNote, resultBox, sentenceBox, diagnostic, actions);
      popup.addEventListener("pointerdown", (event) => {
        if (event.isTrusted && !event.target.closest?.("[data-action]")) {
          setTextLocked(false);
        }
        if (event.isTrusted && event.pointerType !== "mouse") {
          // Any tap may clear the selection on the page.
          selectingInPopup = true;
        }
      });
      popup.addEventListener("mousedown", (event) => {
        if (event.target.closest?.("[data-action]")) {
          // Keep the current selection when a button is pressed.
          event.preventDefault();
          return;
        }
        selectingInPopup = true;
      });
      popup.addEventListener("click", handlePopupClick, true);
      // Always shown as it is; opened as a dialog only in raiseHost.
      const dialog = document.createElement("dialog");
      dialog.append(popup);
      rootNode.append(dialog);

      elements.dialog = dialog;
      elements.popup = popup;
      elements.original = original;
      elements.savedNote = savedNote;
      elements.result = result;
      elements.sentenceBox = sentenceBox;
      elements.sentence = sentence;
      elements.diagnostic = diagnostic;
      elements.saveButton = saveButton;
      elements.saveNewButton = saveNewButton;
      elements.copyButton = copyButton;
      elements.closeButton = closeButton;
      elements.readerButton = readerButton;
      labelPopup();
    }

    // The labels that change with every translation are in resetSaveButton.
    function labelPopup() {
      if (!elements.popup) {
        return;
      }
      elements.saveButton.title = t("Save word for learning");
      elements.saveNewButton.title = t("Save as its own word");
      elements.copyButton.title = t("Copy translation");
      elements.closeButton.title = t("Close");
      elements.closeButton.textContent = t("Close");
      if (elements.readerButton) {
        elements.readerButton.title = t("Open this PDF where a click on the button next to the text is enough");
        elements.readerButton.textContent = t("Open in reader");
      }
    }

    function showDiagnostic(errorCode) {
      if (!elements.diagnostic || !errorCode) {
        return;
      }

      elements.diagnostic.textContent = t("Code: {code}", { code: errorCode });
      elements.diagnostic.hidden = false;
      placePopup();
    }

    function eventTargetsUi(event) {
      const path = event.composedPath?.() || [];
      return path.includes(host) || event.target === host;
    }

    function isHost(element) {
      return Boolean(host) && element === host;
    }

    // Whether the button or the popup is there.
    function coversPoint(x, y) {
      return Boolean(shadow?.elementFromPoint(x, y)?.closest(
        ".selection-translator-button, .selection-translator-popup"
      ));
    }

    function startPendingRequest() {
      requestSerial += 1;
      restartTimeout();
      return requestSerial;
    }

    function restartTimeout() {
      cancelPendingTimer();
      const requestId = requestSerial;
      pendingUiTimer = window.setTimeout(() => {
        if (requestId === requestSerial) {
          closePort();
          showPopup(t("Translation timed out."), true);
        }
      }, translateTimeoutMs);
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
      closePreparedPort();
      hidePopup();
    }

    function hidePopup() {
      cancelPendingRequest();
      contextRequestId = null;
      selectingInPopup = false;
      lookedUpText = null;
      if (elements.popup) {
        elements.popup.hidden = true;
      }
      closeDialog();
      const closedWord = captionWord;
      captionWord = null;
      closedWord?.onClose();
    }

    return {
      coversPoint,
      elements,
      getRoot: ensureRoot,
      handleFullscreenChange: raiseHost,
      handleDocumentMouseDown,
      handleKeyUp,
      handlePointerDown,
      handlePointerUp,
      handleResize,
      handleRuntimeMessage,
      handleScroll,
      handleSelectionEvent,
      hidePopup,
      hideUi,
      isHost,
      scheduleSelectionCheck,
      setMenuLanguage,
      setTargetLanguage,
      showPopup,
      showWord,
      updateSelectionUi
    };
  }

  function styles() {
    return `
      *, *::before, *::after {
        box-sizing: border-box;
        font-family: inherit;
        letter-spacing: 0;
      }

      /* Not on :host, where the inline "all: initial" would override it. */
      .selection-translator-button,
      .selection-translator-popup {
        color-scheme: light;
        /* Generic names only: the page can define a font called "Inter" and
           learn from its downloads which letters the popup shows. */
        font-family: system-ui, sans-serif;
      }

      .selection-translator-button {
        position: fixed;
        width: ${BUTTON_WIDTH}px;
        min-width: ${BUTTON_WIDTH}px;
        height: ${BUTTON_HEIGHT}px;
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
        transform-origin: 0 0;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
        -webkit-user-select: none;
        user-select: none;
      }

      .selection-translator-button:hover {
        background: #115e59;
      }

      .selection-translator-popup {
        position: fixed;
        display: flex;
        flex-direction: column;
        width: min(720px, calc(100vw - 16px));
        max-width: calc(100vw - 16px);
        max-height: max(60vh, min(320px, calc(100vh - 16px)));
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        background: #ffffff;
        color: #0f172a;
        overflow: hidden;
        pointer-events: auto;
        box-shadow: 0 18px 44px rgba(15, 23, 42, 0.24);
        z-index: 2147483647;
        transform-origin: 0 0;
      }

      dialog {
        display: block;
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        width: 100%;
        max-width: none;
        height: 100%;
        max-height: none;
        margin: 0;
        border: 0;
        padding: 0;
        background: none;
        outline: none;
        overflow: visible;
        pointer-events: none;
      }

      dialog::backdrop {
        display: none;
      }

      .selection-translator-popup[hidden] {
        display: none;
      }

      .selection-translator-original-box {
        flex: none;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fafc;
        max-height: min(90px, 25vh);
        overflow: auto;
        overscroll-behavior: contain;
        cursor: text;
      }

      .selection-translator-original {
        padding: 14px 24px;
        color: #374151;
        font-size: 20px;
        line-height: 1.4;
      }

      .selection-translator-saved {
        flex: none;
        padding: 10px 24px;
        border-bottom: 1px solid #99f6e4;
        background: #ccfbf1;
        color: #115e59;
        font-size: 16px;
        line-height: 1.4;
        overflow-wrap: anywhere;
      }

      .selection-translator-saved[hidden] {
        display: none;
      }

      .selection-translator-result-box {
        flex: 0 1 auto;
        min-height: min(92px, 20vh);
        overflow: auto;
        overscroll-behavior: contain;
        cursor: text;
      }

      .selection-translator-result {
        -webkit-user-select: text;
        user-select: text;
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

      .selection-translator-sentence-box {
        flex: 0 1 auto;
        min-height: 48px;
        max-height: min(140px, 25vh);
        overflow: auto;
        overscroll-behavior: contain;
        cursor: text;
      }

      .selection-translator-sentence-box[hidden] {
        display: none;
      }

      .selection-translator-sentence {
        -webkit-user-select: text;
        user-select: text;
        padding: 0 24px 20px;
        color: #475569;
        font-size: 18px;
        line-height: 1.45;
        overflow-wrap: anywhere;
      }

      .selection-translator-sentence mark {
        border-radius: 3px;
        background: #ccfbf1;
        color: #115e59;
      }

      .selection-translator-diagnostic {
        flex: none;
        padding: 0 24px 18px;
        color: #64748b;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
        font-size: 14px;
        line-height: 1.4;
        overflow-wrap: anywhere;
      }

      .selection-translator-actions {
        flex: none;
        display: flex;
        flex-wrap: wrap;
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

      .selection-translator-actions button[hidden] {
        display: none;
      }

      .selection-translator-actions button:hover {
        border-color: #0f766e;
      }

      .selection-translator-actions button:disabled {
        cursor: not-allowed;
        opacity: 0.55;
      }

      .selection-translator-popup[data-sheet] {
        max-width: none;
        border-width: 1px 0 0;
        border-radius: 16px 16px 0 0;
        box-shadow: 0 -8px 32px rgba(15, 23, 42, 0.28);
        padding-bottom: env(safe-area-inset-bottom);
      }

      .selection-translator-popup[data-sheet="top"] {
        border-width: 0 0 1px;
        border-radius: 0 0 16px 16px;
        box-shadow: 0 8px 32px rgba(15, 23, 42, 0.28);
        padding-bottom: 0;
        padding-top: env(safe-area-inset-top);
      }

      .selection-translator-phone .selection-translator-original {
        padding: 12px 16px;
        font-size: 16px;
      }

      .selection-translator-phone .selection-translator-saved {
        padding: 8px 16px;
        font-size: 15px;
      }

      .selection-translator-phone .selection-translator-result-box {
        min-height: 60px;
      }

      .selection-translator-phone .selection-translator-result {
        padding: 14px 16px;
        font-size: 24px;
      }

      .selection-translator-phone .selection-translator-sentence {
        padding: 0 16px 14px;
        font-size: 16px;
      }

      .selection-translator-phone .selection-translator-diagnostic {
        padding: 0 16px 12px;
      }

      .selection-translator-phone .selection-translator-actions {
        gap: 8px;
        padding: 10px 12px;
      }

      .selection-translator-phone .selection-translator-actions button {
        flex: 1 1 auto;
        min-width: 0;
        min-height: 48px;
        padding: 8px 12px;
        font-size: 17px;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }
    `;
  }

  root.SelectionTranslatorContentUi = {
    createSelectionTranslatorUi
  };
})(globalThis);
