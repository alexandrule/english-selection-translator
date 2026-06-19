(function attachSelectionTranslatorContentLogic(root) {
  function normalizeSelectedText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function buildTranslateMessage(selectionText) {
    return {
      type: "TRANSLATE_SELECTION",
      text: normalizeSelectedText(selectionText)
    };
  }

  function getSelectedText(win) {
    const selection = win?.getSelection?.();
    return normalizeSelectedText(selection?.toString?.() || "");
  }

  root.SelectionTranslatorContentLogic = {
    normalizeSelectedText,
    buildTranslateMessage,
    getSelectedText
  };
})(globalThis);
