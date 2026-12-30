// The page's half of the reader. In the extension the content scripts live in a
// world of their own, with the button and the popup. A WebView offers no such
// world on every phone, so here the page can see and change all of this. It
// therefore has no secrets and no way to call the app: it only answers what is
// selected, or which word of a video was tapped, when the app asks. The button,
// the popup, the translations and the saved words are in another WebView on top
// (overlay.js), which takes the answer as untrusted text.
(function attachPageUi(root) {
  const { createSelectionTranslatorUi: createUi } = root.SelectionTranslatorContentUi;
  const MAX_TEXT_LENGTH = 10_001;

  function createPageUi(options) {
    const { document, window, logic } = options;
    // Only for the captions it can hold above a video.
    const ui = createUi(options);
    let selectionRoot = null;
    let word = null;
    let wordId = 0;
    let known = { text: "", sentence: "", start: 0 };

    document.adoptedStyleSheets = [...document.adoptedStyleSheets, createSheet(PAGE_STYLES)];

    // Many pages forbid <style> elements, but not these.
    function createSheet(css) {
      const sheet = new window.CSSStyleSheet();
      sheet.replaceSync(css);
      return sheet;
    }

    function getRoot() {
      const shadow = ui.getRoot();
      window.queueMicrotask(() => {
        shadow.adoptedStyleSheets = [...shadow.querySelectorAll("style")]
          .map(({ textContent }) => createSheet(textContent));
      });
      return shadow;
    }

    function rememberRoot(event) {
      const node = event.composedPath()[0]?.getRootNode?.();
      selectionRoot = node?.host ? node : null;
    }

    function getSelection() {
      const inside = selectionRoot?.isConnected && selectionRoot.getSelection?.();
      return inside && String(inside) ? inside : window.getSelection();
    }

    // In pixels of the screen: people zoom, and pages made for computers are
    // shown shrunk.
    function toScreen(rect) {
      const { offsetLeft, offsetTop, scale } = window.visualViewport;
      return {
        left: (rect.left - offsetLeft) * scale,
        top: (rect.top - offsetTop) * scale,
        width: rect.width * scale,
        height: rect.height * scale
      };
    }

    function readWord() {
      return {
        kind: "word",
        id: wordId,
        text: word.text,
        sentence: word.sentence,
        start: word.start,
        rect: toScreen(word.anchor.getBoundingClientRect())
      };
    }

    function readSelection() {
      const selection = getSelection();
      const text = logic.getSelectedText({ getSelection: () => selection }).slice(0, MAX_TEXT_LENGTH);
      const range = text && selection.rangeCount ? selection.getRangeAt(0) : null;
      const rect = range?.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) {
        return { kind: "none" };
      }
      if (known.text !== text || known.node !== range.startContainer || known.offset !== range.startOffset) {
        known = {
          text,
          node: range.startContainer,
          offset: range.startOffset,
          ...(logic.canSaveWord(text) ? logic.findSentence(range, window) : { sentence: "", start: 0 })
        };
      }
      const { sentence, start } = known;
      return { kind: "selection", text, sentence, start, rect: toScreen(rect) };
    }

    // The app calls these two; see ReaderActivity.
    Object.defineProperty(window, "selectionTranslatorReader", {
      value: Object.freeze({
        read: () => JSON.stringify({
          ...(word ? readWord() : readSelection()),
          title: document.title.slice(0, 300)
        }),
        closeWord(id) {
          if (word && (id === undefined || id === wordId)) {
            const { onClose } = word;
            word = null;
            onClose();
          }
        }
      })
    });

    const ignore = () => {};
    return {
      coversPoint: () => false,
      getRoot,
      handleDocumentMouseDown: ignore,
      handleFullscreenChange: ui.handleFullscreenChange,
      handleKeyUp: ignore,
      handlePointerDown: rememberRoot,
      handlePointerUp: ignore,
      handleResize: ignore,
      handleRuntimeMessage: ignore,
      handleScroll: ignore,
      handleSelectionEvent: ignore,
      hideUi: () => window.selectionTranslatorReader.closeWord(),
      isHost: ui.isHost,
      setMenuLanguage: ignore,
      setTargetLanguage: ignore,
      showWord(next) {
        word = next;
        wordId += 1;
      }
    };
  }

  root.SelectionTranslatorContentUi = { createSelectionTranslatorUi: createPageUi };
})(globalThis);
