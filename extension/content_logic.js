(function attachSelectionTranslatorContentLogic(root) {
  const MAX_SAVED_WORDS = 5;
  const MAX_SAVED_LENGTH = 80;
  // Text read on each side of the selection when looking for its sentence.
  const SENTENCE_REACH = 300;

  // Marks where a word may break. Nobody sees them, and they garble the
  // translation.
  const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]/g;

  function normalizeSelectedText(value) {
    return collapseSpaces(String(value || "")).trim();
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

  // Drops punctuation caught at the edges of a selection.
  function cleanWord(value) {
    return normalizeSelectedText(value)
      .replace(/^[\s.,;:!?…"'“”‘’«»()[\]{}–—-]+|[\s.,;:!?…"'“”‘’«»()[\]{}–—-]+$/g, "");
  }

  // Words and short phrases can be saved for learning; longer text cannot.
  function canSaveWord(value) {
    const word = typeof value === "string" ? cleanWord(value) : "";
    return /\p{L}/u.test(word) &&
      word.length <= MAX_SAVED_LENGTH &&
      word.split(" ").length <= MAX_SAVED_WORDS;
  }

  // The sentence around a selected page range, or "" when there is none.
  function getSentence(range, win) {
    return findSentence(range, win).sentence;
  }

  // The same sentence, and where the selected text starts in it.
  function findSentence(range, win) {
    const start = range?.startContainer;
    if (!start || !win.getComputedStyle) {
      return { sentence: "", start: 0 };
    }
    const before = collectText(start, range.startOffset, "previousNode", win);
    const selected = collapseSpaces(range.toString());
    const after = collectText(range.endContainer, range.endOffset, "nextNode", win);
    return locateSentence(before, selected, after);
  }

  function pickSentence(before, selected, after) {
    return locateSentence(before, selected, after).sentence;
  }

  function locateSentence(before, selected, after) {
    const text = before + selected + after;
    const start = before.length + selected.length - selected.trimStart().length;
    const end = before.length + selected.trimEnd().length;
    const segments = new Intl.Segmenter("en", { granularity: "sentence" }).segment(text);
    let sentence = "";
    let sentenceStart = 0;
    for (const { segment, index } of segments) {
      if (index < end && index + segment.length > start) {
        sentenceStart = sentence ? sentenceStart : index;
        sentence += segment;
      }
    }
    return {
      sentence: normalizeSelectedText(sentence),
      start: collapseSpaces(text.slice(sentenceStart, start)).trimStart().length
    };
  }

  // Reads text from a range boundary until the paragraph or line ends.
  function collectText(node, offset, direction, win) {
    const backwards = direction === "previousNode";
    let text = "";
    if (node.nodeType === 3) {
      text = backwards ? node.data.slice(0, offset) : node.data.slice(offset);
    } else {
      // The boundary sits between child nodes: start from the selected one.
      node = node.childNodes[backwards ? offset : offset - 1];
      while (!backwards && node?.lastChild) {
        node = node.lastChild;
      }
    }
    const block = node && getBlock(node, win);
    if (!block) {
      return "";
    }
    // 1 | 4: elements and text nodes.
    const walker = node.ownerDocument.createTreeWalker(block, 1 | 4);
    walker.currentNode = node;
    while (text.length < SENTENCE_REACH) {
      const next = walker[direction]();
      if (!next || next === block || next.nodeName === "BR") {
        break;
      }
      if (next.nodeType !== 3 || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(next.parentNode.nodeName)) {
        continue;
      }
      if (getBlock(next, win) !== block) {
        break;
      }
      text = backwards ? next.data + text : text + next.data;
    }
    return collapseSpaces(backwards ? text.slice(-SENTENCE_REACH) : text.slice(0, SENTENCE_REACH));
  }

  function getBlock(node, win) {
    let element = node.parentElement;
    while (element?.parentElement && /^(inline|contents)/.test(win.getComputedStyle(element).display)) {
      element = element.parentElement;
    }
    return element;
  }

  function collapseSpaces(value) {
    return value.replace(INVISIBLE, "").replace(/\s+/g, " ");
  }

  root.SelectionTranslatorContentLogic = {
    canSaveWord,
    cleanWord,
    findSentence,
    getSentence,
    locateSentence,
    pickSentence,
    normalizeSelectedText,
    buildTranslateMessage,
    getSelectedText
  };
})(globalThis);
