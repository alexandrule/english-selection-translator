// Makes the words of video subtitles clickable. Captions that a player draws in
// the page are read where they are. Captions of a <track> are drawn by the
// browser, out of reach, so they are hidden and drawn again here.
(function attachSelectionTranslatorVideo(root) {
  // Where players that draw their own captions put them.
  const PLAYER_CAPTIONS = [
    ".ytp-caption-window-container", // YouTube
    ".player-timedtext", // Netflix
    ".vp-captions", // Vimeo
    ".vjs-text-track-display", // Video.js
    ".jw-captions", // JW Player
    ".shaka-text-container", // Shaka Player
    ".plyr__captions", // Plyr
    ".mejs__captions-layer", // MediaElement.js
    ".vds-captions", // Vidstack
    ".bmpui-ui-subtitle-overlay", // Bitmovin
    ".art-subtitle", // ArtPlayer
    ".dplayer-subtitle" // DPlayer
  ].join(",");
  const CONTROLS = "a, button, input, select, textarea, [role=button], [role=slider], [role^=menu]";
  // Marks a video whose captions are drawn here; content_styles.css hides the
  // browser's own. Unlike changing the track, players and menus do not notice.
  const DRAWN = "data-selection-translator-captions";
  const POINTED = "data-selection-translator-word";
  // Everything a player could take as a click.
  const PRESS_EVENTS = [
    "pointerdown", "touchstart", "mousedown", "pointerup", "pointercancel", "touchend", "mouseup",
    "click", "dblclick"
  ];
  const DISMISS = "dismiss";
  // Captions change while people aim: the old word stays clickable this long.
  const AIM_MS = 300;
  // Captions further apart than this do not share a sentence.
  const MAX_GAP_SECONDS = 3;
  const MAX_NEIGHBOURS = 6;
  // Automatic captions often have no punctuation to find a sentence by.
  const LOOSE_WORDS = 10;
  const MAX_REACH = 250;
  const NATIVE_CONTROLS_HEIGHT = 72;
  const LINE_HEIGHT = 1.35;

  function isEnglish(language) {
    return /^((en|und)([-_].*)?)?$/i.test(language || "");
  }

  function findWords(text) {
    return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu)]
      .filter(([word]) => /[a-z]/i.test(word))
      .map((match) => ({ word: match[0], index: match.index }));
  }

  function splitWords(text) {
    return text.split(/\s+/).filter(Boolean);
  }

  // How many words at the end of one caption are shown again at the start of
  // the next, as in captions that scroll up line by line.
  function countRepeated(text, next) {
    const first = splitWords(text.toLowerCase());
    const second = splitWords(next.toLowerCase());
    for (let count = Math.min(first.length, second.length); count > 0; count -= 1) {
      if (first.slice(-count).every((word, index) => word === second[index])) {
        // One repeated word is more likely part of the text: "very" / "very good".
        return count > 1 || first.length === 1 || second.length === 1 ? count : 0;
      }
    }
    return 0;
  }

  // Adds the caption on screen to the text of the captions before it.
  function rememberCaption(heard, shown, time) {
    if (!shown.trim()) {
      return heard;
    }
    const continues = heard && time >= heard.time && time - heard.time <= MAX_GAP_SECONDS;
    const text = continues ? heard.text : "";
    const added = splitWords(shown).slice(countRepeated(text, shown)).join(" ");
    return { text: `${text}\n${added}`.trim().slice(-2 * MAX_REACH), time };
  }

  // A line break inside a sentence is a space; a new speaker starts a new line.
  function joinLines(text) {
    return text.replace(/\s*\n\s*(?![\s–—>-])/g, " ");
  }

  function endsSentence(text) {
    return /(?<!\.\.)[.!?]["'”’)\]]*\s*$/.test(text);
  }

  // The sentence around a caption's word. `earlier` and `later` are the captions
  // next to the one shown, nearest first.
  function locateCaptionSentence({ shown, start, word, earlier = [], later = [] }, logic) {
    let lead = "";
    for (const text of earlier) {
      const words = splitWords(joinLines(text));
      const kept = words.slice(0, words.length - countRepeated(text, `${lead}\n${shown}`)).join(" ");
      if (endsSentence(kept)) {
        break;
      }
      lead = `${kept}\n${lead}`;
    }
    let tail = "";
    for (const text of later) {
      if (endsSentence(shown + tail)) {
        break;
      }
      tail += `\n${splitWords(text).slice(countRepeated(shown + tail, text)).join(" ")}`;
    }

    let before = joinLines(`${lead}\n${shown.slice(0, start)}`);
    let after = joinLines(shown.slice(start + word.length) + tail);
    if (!/[.!?…]/.test(before + after)) {
      before = before.match(new RegExp(`(\\S+\\s+){0,${LOOSE_WORDS}}\\S*$`))[0];
      after = after.match(new RegExp(`^\\S*(\\s+\\S+){0,${LOOSE_WORDS}}`))[0];
    }
    return logic.locateSentence(before.slice(-MAX_REACH), word, after.slice(0, MAX_REACH));
  }

  // Captions close to the shown one in time, nearest first, or null when the
  // track does not have the shown one.
  function findNeighbours(cues, shown, time, readCue) {
    const plain = (text) => splitWords(text).join(" ");
    const target = plain(shown);
    const isShown = (cue) => cue.startTime <= time + 0.5 && cue.endTime >= time - 0.5 &&
      plain(readCue(cue)) && target.includes(plain(readCue(cue)));
    const first = cues.findIndex(isShown);
    if (first < 0) {
      return null;
    }
    const last = cues.findLastIndex(isShown);
    const collect = (index, step) => {
      const texts = [];
      while (texts.length < MAX_NEIGHBOURS) {
        const [from, to] = step < 0 ? [cues[index - 1], cues[index]] : [cues[index], cues[index + 1]];
        if (!from || !to || to.startTime - from.endTime > MAX_GAP_SECONDS) {
          break;
        }
        texts.push(readCue(step < 0 ? from : to));
        index += step;
      }
      return texts;
    };
    return { earlier: collect(first, -1), later: collect(last, 1) };
  }

  // Where a cue goes, as CSS. Without a line of its own it joins the others at
  // the bottom. See "processing cue settings" in the WebVTT standard.
  function placeCue({ line = "auto", snapToLines = true, position = "auto", align = "center", size = 100 }) {
    const side = { start: "left", left: "left", end: "right", right: "right" }[align] || "center";
    const x = position === "auto" ? { left: 0, right: 100, center: 50 }[side] : position;
    const room = { left: 100 - x, right: x, center: 2 * Math.min(x, 100 - x) }[side];
    const width = Math.min(size, room);
    const left = { left: x, right: x - width, center: x - width / 2 }[side];
    const style = { left: `${left}%`, width: `${width}%`, textAlign: side };
    if (typeof line === "number" && !snapToLines) {
      style.top = `${line}%`;
    } else if (typeof line === "number" && line >= 0 && line < 8) {
      style.top = `${line * LINE_HEIGHT}em`;
    }
    return style;
  }

  function readCue(cue) {
    return cue.getCueAsHTML?.().textContent ?? cue.text ?? "";
  }

  function isInside(rect, x, y) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function createVideoCaptions({ document, window, chrome, logic, ui }) {
    // Ends all listeners at once when the setting is turned off.
    let listening = null;
    let resizeObserver = null;
    // For each video: the captions drawn here, and the text of the player's own.
    const videos = new Map();
    let shadow = null;
    let highlight = null;
    let pointer = null;
    let pointedElement = null;
    let hoverFrame = null;
    let aimTimer = null;
    // The word under the pointer, the one being pressed and the one in the popup.
    let hovered = null;
    let pressed = null;
    let opened = null;
    let pausedVideo = null;

    function setEnabled(enabled) {
      if (enabled) {
        start();
      } else {
        stop();
      }
    }

    function start() {
      if (listening) {
        return;
      }
      listening = new AbortController();
      // Media events do not bubble, but the document can capture them. Until a
      // video sends one, these listeners are all that runs on the page.
      for (const type of ["loadedmetadata", "play", "timeupdate"]) {
        document.addEventListener(type, handleMediaEvent, { capture: true, signal: listening.signal });
      }
      document.querySelectorAll("video").forEach(update);
    }

    function stop() {
      listening?.abort();
      listening = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      window.clearTimeout(aimTimer);
      aimTimer = null;
      pointer = null;
      pressed = null;
      if (highlight) {
        showHovered(null);
      }
      for (const video of [...videos.keys()]) {
        forget(video);
      }
    }

    function handleMediaEvent({ target }) {
      if (target.nodeName === "VIDEO") {
        update(target);
        rememberPlayerCaptions(target);
        checkHover();
      }
    }

    function update(video) {
      // After the extension is updated, pages keep the old script without it.
      if (!chrome.runtime?.id) {
        stop();
        return;
      }
      if (!video.isConnected) {
        forget(video);
        return;
      }
      if (!videos.has(video)) {
        watch(video);
      }
      for (const track of video.textTracks) {
        // Adding the same listener again does nothing.
        track.addEventListener("cuechange", videos.get(video).update, { signal: listening.signal });
      }
      drawCaptions(video);
    }

    function watch(video) {
      const { signal } = listening;
      if (!resizeObserver) {
        startPointer(signal);
        // Also reports a video that was removed from the page.
        resizeObserver = new ResizeObserver((entries) => entries.forEach(({ target }) => update(target)));
      }
      const state = {
        layer: null,
        drawn: "",
        heard: null,
        update() {
          if (videos.get(video) === state) {
            update(video);
            checkHover();
          }
        }
      };
      videos.set(video, state);
      resizeObserver.observe(video);
      for (const type of ["change", "addtrack", "removetrack"]) {
        video.textTracks.addEventListener(type, state.update, { signal });
      }
    }

    function forget(video) {
      resizeObserver?.unobserve(video);
      video.removeAttribute(DRAWN);
      videos.get(video)?.layer?.remove();
      videos.delete(video);
    }

    function startPointer(signal) {
      window.addEventListener("mousemove", handleMouseMove, { capture: true, passive: true, signal });
      document.addEventListener("mouseout", handleMouseOut, { passive: true, signal });
      for (const type of PRESS_EVENTS) {
        const passive = type === "touchstart";
        window.addEventListener(type, handlePress, { capture: true, passive, signal });
      }
      document.addEventListener("scroll", redraw, { capture: true, passive: true, signal });
      window.addEventListener("resize", redraw, { signal });
    }

    // Captions of a <track>.

    function redraw() {
      [...videos.keys()].forEach(drawCaptions);
    }

    function drawCaptions(video) {
      const state = videos.get(video);
      const cues = getCuesToDraw(video);
      const place = cues && getPlace(video);
      if (!place) {
        // Back to the browser's own captions.
        video.removeAttribute(DRAWN);
        if (state.layer) {
          state.layer.hidden = true;
        }
        return;
      }
      if (!video.hasAttribute(DRAWN)) {
        video.setAttribute(DRAWN, "");
      }
      state.layer ??= createLayer();
      state.layer.hidden = false;
      const text = JSON.stringify(cues.map(readCue));
      if (state.drawn !== text) {
        state.drawn = text;
        fillLayer(state.layer, cues);
      }
      placeLayer(state.layer, place);
    }

    // The cues on screen, or null when the browser should keep drawing them.
    function getCuesToDraw(video) {
      const shown = [...video.textTracks].filter(({ kind, mode }) =>
        mode === "showing" && (kind === "captions" || kind === "subtitles"));
      if (shown.length === 0 || !shown.every(({ language }) => isEnglish(language))) {
        return null;
      }
      const cues = shown.flatMap((track) => [...(track.activeCues || [])]);
      return cues.some((cue) => cue.vertical || cue.region) ? null : cues;
    }

    function getPlace(video) {
      if (video === document.pictureInPictureElement ||
        !video.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        return null;
      }
      const rect = video.getBoundingClientRect();
      const player = getPlayer(video);
      const x = rect.left + rect.width / 2;
      // Something else of the page may cover the captions, or they are scrolled away.
      if (!getAncestors(getElementAt(x, rect.bottom - rect.height / 10)).includes(player)) {
        return null;
      }
      return { rect, bar: getBarHeight(video, player, rect, x) };
    }

    // How much of the video's bottom is under the player's control bar.
    function getBarHeight(video, player, rect, x) {
      // A full-screen video always has the browser's controls.
      if (video.controls || video === document.fullscreenElement) {
        return Math.min(NATIVE_CONTROLS_HEIGHT, rect.height / 2);
      }
      let height = 0;
      for (const y of [rect.bottom - 10, rect.bottom - 30]) {
        for (const element of getAncestors(getElementAt(x, y))) {
          const bar = element.getBoundingClientRect();
          if (element === player || element.contains(video) || bar.height > rect.height * 0.4) {
            break;
          }
          if (bar.height > 0) {
            height = Math.max(height, rect.bottom - bar.top);
          }
        }
      }
      return height;
    }

    // The largest element around the video, or a given part of the player, that
    // is not much more than that.
    function getPlayer(video, part = video) {
      const area = (element) => {
        const { width, height } = element.getBoundingClientRect();
        return width * height;
      };
      const largest = 2 * Math.max(area(video), area(part));
      let player = part;
      for (let next = part.parentElement; next && next !== document.body; next = next.parentElement) {
        if (area(next) > largest) {
          break;
        }
        player = next;
      }
      return player;
    }

    function getRoot() {
      if (!shadow) {
        shadow = ui.getRoot();
        const style = document.createElement("style");
        style.textContent = styles();
        highlight = document.createElement("div");
        highlight.className = "video-word";
        highlight.hidden = true;
        shadow.append(style, highlight);
      }
      return shadow;
    }

    function createLayer() {
      const layer = document.createElement("div");
      layer.className = "video-captions";
      // Keeps page scripts from selecting anything here with window.find().
      layer.inert = true;
      getRoot().insertBefore(layer, highlight);
      return layer;
    }

    function fillLayer(layer, cues) {
      const bottom = document.createElement("div");
      bottom.className = "video-captions-bottom";
      const placed = [];
      for (const cue of cues) {
        const box = document.createElement("div");
        const text = document.createElement("span");
        text.textContent = readCue(cue);
        box.append(text);
        const { left, ...style } = placeCue(cue);
        Object.assign(box.style, style);
        if (style.top) {
          box.style.left = left;
          placed.push(box);
        } else {
          box.style.marginLeft = left;
          bottom.append(box);
        }
      }
      layer.replaceChildren(bottom, ...placed);
    }

    function placeLayer(layer, { rect, bar }) {
      Object.assign(layer.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        // As large as the browser draws them.
        fontSize: `${Math.min(rect.width, rect.height) / 20}px`
      });
      const [bottom, ...placed] = layer.children;
      const lowest = rect.height - Math.max(bar, rect.height / 50);
      bottom.style.bottom = `${rect.height - lowest}px`;
      for (const box of placed) {
        box.style.transform = "";
        const below = box.offsetTop + box.offsetHeight - lowest;
        box.style.transform = below > 0 ? `translateY(${-below}px)` : "";
      }
    }

    // Captions the player draws in the page.

    function* getPlayerCaptions() {
      for (const captions of document.querySelectorAll(PLAYER_CAPTIONS)) {
        let part = captions.parentElement;
        while (part && !part.querySelector("video")) {
          part = part.parentElement;
        }
        if (part) {
          const video = part.querySelector("video");
          yield { captions, video, player: getPlayer(video, part) };
        }
      }
    }

    function rememberPlayerCaptions(video) {
      for (const found of getPlayerCaptions()) {
        if (found.video === video && videos.has(video)) {
          const state = videos.get(video);
          state.heard = rememberCaption(state.heard, readCaptions(found.captions).text, video.currentTime);
        }
      }
    }

    // The text on screen, with a line break between lines, and where a position
    // in one of its text nodes is.
    function readCaptions(captions, node = null, index = 0) {
      let text = "";
      let start = 0;
      // 1 | 4: elements and text nodes.
      const walker = document.createTreeWalker(captions, 1 | 4);
      while (walker.nextNode()) {
        const next = walker.currentNode;
        if (next.nodeType === 3) {
          start = next === node ? text.length + index : start;
          text += next.data;
        } else if (next.nodeName === "BR" || !/^(inline|contents)/.test(window.getComputedStyle(next).display)) {
          text += "\n";
        }
      }
      return { text, start };
    }

    // Finding the word under the pointer. This works from positions, because
    // players put other elements over the captions or let clicks through them.

    function findWord(x, y) {
      if (ui.coversPoint(x, y)) {
        return null;
      }
      const drawn = [...videos].filter(([, { layer }]) => layer && !layer.hidden)
        .map(([video, { layer }]) => ({ captions: layer, player: getPlayer(video), video }));
      for (const found of [...drawn, ...getPlayerCaptions()]) {
        const place = findWordPlace(found.captions, x, y);
        if (place) {
          return isReachable(found, x, y) ? describeWord(found, place) : null;
        }
      }
      return null;
    }

    function findWordPlace(captions, x, y) {
      const range = document.createRange();
      const walker = document.createTreeWalker(captions, 4);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        range.selectNodeContents(node);
        if (!isInside(widen(range.getBoundingClientRect()), x, y) ||
          !node.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
          continue;
        }
        for (const { word, index } of findWords(node.data)) {
          range.setStart(node, index);
          range.setEnd(node, index + word.length);
          const rect = [...range.getClientRects()].map(widen).find((each) => isInside(each, x, y));
          if (rect && !isCutOff(node.parentElement, captions, x, y)) {
            return { node, data: node.data, index, word, rect };
          }
        }
      }
      return null;
    }

    // Captions that scroll up keep the lines that have left their box.
    function isCutOff(element, captions, x, y) {
      for (; element && element !== captions; element = element.parentElement) {
        if (window.getComputedStyle(element).overflowY !== "visible" &&
          !isInside(element.getBoundingClientRect(), x, y)) {
          return true;
        }
      }
      return false;
    }

    // Clicks that just miss a word would pause the video instead.
    function widen({ left, top, right, bottom }) {
      const extra = (bottom - top) / 10;
      return { left: left - extra, top, right: right + extra, bottom };
    }

    // Not when a menu, button or another part of the page is over the word.
    function isReachable({ player }, x, y) {
      const elements = getAncestors(getElementAt(x, y));
      if (!elements.includes(player)) {
        return false;
      }
      const control = elements.find((element) => element.matches(CONTROLS));
      // Some players cover the whole video with a play button.
      return !control || control.getBoundingClientRect().height > player.getBoundingClientRect().height / 2;
    }

    function getElementAt(x, y) {
      const full = document.fullscreenElement;
      if (full?.nodeName === "VIDEO") {
        // Only this script can put something over it.
        return full;
      }
      let element = null;
      let next = document.elementsFromPoint(x, y).find((each) => !ui.isHost(each));
      while (next) {
        element = next;
        // Newer players keep their controls in shadow roots.
        const inside = element.shadowRoot;
        next = inside?.elementsFromPoint(x, y).find((each) => each.getRootNode() === inside);
      }
      return element;
    }

    // The element and everything around it, also outside its shadow root.
    function getAncestors(element) {
      const elements = [];
      for (; element; element = element.parentElement || element.getRootNode().host) {
        elements.push(element);
      }
      return elements;
    }

    function describeWord({ captions, player, video }, place) {
      const { node, data, index, word, rect } = place;
      if (hovered?.node === node && hovered.data === data && hovered.index === index) {
        return { ...hovered, rect };
      }
      const { text: shown, start } = readCaptions(captions, node, index);
      const context = getContext(captions, video, shown);
      if (!context) {
        return null;
      }
      const { sentence, start: startInSentence } = locateCaptionSentence({ shown, start, word, ...context }, logic);
      return {
        ...place,
        captions,
        player,
        video,
        text: word,
        sentence,
        start: startInSentence
      };
    }

    // The captions around the shown one, or null when it is not English.
    function getContext(captions, video, shown) {
      for (const { cues, language } of video.textTracks) {
        const neighbours = cues && findNeighbours([...cues], shown, video.currentTime, readCue);
        if (neighbours) {
          return isEnglish(language) ? neighbours : null;
        }
      }
      const marked = captions.lang ? captions : captions.querySelector("[lang]");
      if (!isEnglish(marked?.lang)) {
        return null;
      }
      const { heard } = videos.get(video) || {};
      return { earlier: heard ? [heard.text] : [] };
    }

    // The popup keeps clear of the lines around the word, and keeps its place
    // on the video when that moves or fills the screen.
    function createAnchor(video, captions, wordRect) {
      const height = wordRect.bottom - wordRect.top;
      let { top, bottom } = wordRect;
      const range = document.createRange();
      const walker = document.createTreeWalker(captions, 4);
      while (walker.nextNode()) {
        range.selectNodeContents(walker.currentNode);
        const rect = range.getBoundingClientRect();
        if (rect.height && rect.bottom > wordRect.top - 3 * height && rect.top < wordRect.bottom + 3 * height) {
          top = Math.min(top, rect.top);
          bottom = Math.max(bottom, rect.bottom);
        }
      }
      const then = video.getBoundingClientRect();
      return {
        getBoundingClientRect() {
          const now = video.getBoundingClientRect();
          const x = (value) => now.left + (value - then.left) / then.width * now.width;
          const y = (value) => now.top + (value - then.top) / then.height * now.height;
          return new DOMRect(x(wordRect.left), y(top), x(wordRect.right) - x(wordRect.left), y(bottom) - y(top));
        }
      };
    }

    // Pointing at a word.

    function handleMouseMove(event) {
      if (!event.isTrusted) {
        return;
      }
      pointer = { x: event.clientX, y: event.clientY };
      hoverFrame ??= window.requestAnimationFrame(() => {
        hoverFrame = null;
        // Moving the mouse can bring up the player's control bar.
        redraw();
        checkHover();
      });
    }

    function handleMouseOut(event) {
      if (!event.relatedTarget) {
        pointer = null;
        updateHover();
      }
    }

    function updateHover() {
      window.clearTimeout(aimTimer);
      aimTimer = null;
      if (listening) {
        showHovered(pointer && findWord(pointer.x, pointer.y));
      }
    }

    // Follows the pointer, and captions that change under it.
    function checkHover() {
      if (!pointer) {
        return;
      }
      const changed = hovered &&
        !(hovered.node.isConnected && hovered.node.data.startsWith(hovered.word, hovered.index));
      if (changed && isInside(hovered.rect, pointer.x, pointer.y)) {
        aimTimer ??= window.setTimeout(updateHover, AIM_MS);
      } else {
        updateHover();
      }
    }

    function showHovered(word) {
      hovered = word;
      const element = word && getElementAt(pointer.x, pointer.y);
      if (pointedElement !== element) {
        pointedElement?.removeAttribute(POINTED);
        element?.setAttribute(POINTED, "");
        pointedElement = element;
      }
      if (!word && !highlight) {
        return;
      }
      getRoot();
      highlight.hidden = !word;
      if (word) {
        const { left, top, right, bottom } = word.rect;
        Object.assign(highlight.style, {
          left: `${left}px`,
          top: `${top}px`,
          width: `${right - left}px`,
          height: `${bottom - top}px`
        });
      }
    }

    // Clicking a word. The player must not see any part of that click.

    function handlePress(event) {
      if (!event.isTrusted) {
        return;
      }
      if (event.type === "pointerdown") {
        pressed = getPressTarget(event);
      }
      // A click without a pointer comes from the keyboard.
      if (!pressed || (event.type === "click" && event.detail === 0)) {
        return;
      }
      if (event.type === "pointercancel") {
        // The finger scrolls the page.
        pressed = null;
        return;
      }
      event.stopImmediatePropagation();
      // Keeps the focus in the player. After a touch it also keeps the click
      // away, which browsers do not send for a video with their own controls.
      if (/^mouse|click$|^touchend$/.test(event.type)) {
        event.preventDefault();
      }
      if (event.type !== "click" && event.type !== "touchend") {
        return;
      }
      const { clientX, clientY } = event.changedTouches?.[0] || event;
      const target = pressed;
      if (event.type === "touchend") {
        pressed = null;
      }
      if (target === DISMISS) {
        ui.hideUi();
      } else if (isInside(target.rect, clientX, clientY)) {
        openWord(target);
      }
    }

    function getPressTarget(event) {
      if (event.button !== 0 || event.composedPath().some(ui.isHost)) {
        return null;
      }
      const { clientX: x, clientY: y } = event;
      const word = hovered && isInside(hovered.rect, x, y) ? hovered : findWord(x, y);
      // With the popup open, a click on the video closes it, which resumes the
      // video. The player would pause it again.
      const onPlayer = opened && getAncestors(getElementAt(x, y)).includes(opened.player);
      return word || (onPlayer ? DISMISS : null);
    }

    function openWord(word) {
      if (opened?.node === word.node && opened.data === word.data && opened.index === word.index) {
        // The second click of a double click.
        return;
      }
      const { video } = word;
      if (pausedVideo && pausedVideo !== video) {
        resume();
      }
      if (!video.paused) {
        pausedVideo = video;
        video.pause();
        // From here on it is the viewer who decides.
        video.addEventListener("play", () => {
          pausedVideo = null;
        }, { once: true });
      }
      opened = word;
      ui.showWord({
        ...word,
        video,
        anchor: createAnchor(video, word.captions, word.rect),
        onClose: handlePopupClose
      });
    }

    function handlePopupClose() {
      opened = null;
      resume();
    }

    function resume() {
      const video = pausedVideo;
      pausedVideo = null;
      if (video?.isConnected && video.paused) {
        video.play().catch(() => {
          // The page may have removed or changed the video.
        });
      }
    }

    return { setEnabled };
  }

  function styles() {
    return `
      .video-captions, .video-captions * {
        position: absolute;
        pointer-events: none;
        user-select: none;
      }

      .video-captions[hidden], .video-word[hidden] {
        display: none;
      }

      .video-captions {
        position: fixed;
        overflow: hidden;
        color: #ffffff;
        font-family: sans-serif;
        line-height: ${LINE_HEIGHT};
        white-space: pre-line;
      }

      .video-captions .video-captions-bottom {
        left: 0;
        width: 100%;
        display: flex;
        flex-direction: column-reverse;
      }

      .video-captions .video-captions-bottom > div {
        position: static;
      }

      .video-captions span {
        position: static;
        background: rgba(0, 0, 0, 0.8);
        padding: 0 0.15em;
        box-decoration-break: clone;
        -webkit-box-decoration-break: clone;
      }

      .video-word {
        position: fixed;
        border-radius: 4px;
        background: rgba(45, 212, 191, 0.4);
        box-shadow: 0 0 0 2px #2dd4bf;
        pointer-events: none;
      }
    `;
  }

  root.SelectionTranslatorVideo = {
    createVideoCaptions,
    findNeighbours,
    findWords,
    isEnglish,
    locateCaptionSentence,
    placeCue,
    rememberCaption
  };
})(globalThis);
