import "./pdf_polyfill.js";
import {
  AnnotationMode, GlobalWorkerOptions, PasswordResponses, getDocument
} from "./vendor/pdfjs/pdf.min.mjs";
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from "./vendor/pdfjs/pdf_viewer.mjs";
import {
  FILES_UNREACHABLE, FILE_ACCESS_NEEDED, SCANNED, UNSUPPORTED_ADDRESS, describeFailure, getFileName, parsePdfAddress
} from "./pdf_source.js";
import { t } from "./page_text.js";
import { isSafariBuild } from "./platform.js";
import { findTextAround, findWholeWord, joinLines } from "./pdf_text.js";

const VENDOR = new URL("vendor/pdfjs/", import.meta.url).href;
const TEXT_PIECES = ".textLayer span:not(.markedContent)";

const $ = (id) => document.getElementById(id);
// The same object the content scripts on this page use.
const logic = globalThis.SelectionTranslatorContentLogic;

GlobalWorkerOptions.workerSrc = new URL("pdf_worker.js", import.meta.url).href;

const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK });
const viewer = new PDFViewer({
  container: $("container"),
  viewer: $("viewer"),
  eventBus,
  linkService,
  annotationMode: AnnotationMode.ENABLE,
  imageResourcesPath: `${VENDOR}images/`,
  enableAutoLinking: false,
  enableSelectionRendering: false,
  // PDF.js would put its translated labels into the page as HTML.
  l10n: { pause() {}, resume() {} }
});
linkService.setViewer(viewer);

let loadingTask = null;
let answerPassword = null;

const address = new URLSearchParams(location.search).get("file");
if (address) {
  openAddress(address);
} else {
  showStart();
}

async function openAddress(value) {
  const url = parsePdfAddress(value);
  if (!url) {
    showStart(t(UNSUPPORTED_ADDRESS));
    return;
  }
  const isLocal = url.protocol === "file:";
  if (isLocal && !await chrome.extension.isAllowedFileSchemeAccess()) {
    showStart(t(isSafariBuild() ? FILES_UNREACHABLE : FILE_ACCESS_NEEDED));
    return;
  }
  $("original").href = url.href;
  $("original").hidden = false;
  try {
    // With the cookies of the site, for PDFs behind a login.
    await openPdf({ url: url.href, withCredentials: true }, {
      address: url.href,
      name: getFileName(url.href),
      hash: url.hash.slice(1)
    });
  } catch (error) {
    const contentType = isLocal || error?.name !== "InvalidPDFException" ? "" : await getContentType(url);
    showStart(describeFailure(error, { isLocal, contentType }));
  }
}

async function openFile(file) {
  // Reloading must not bring back the PDF opened before.
  history.replaceState(null, "", location.pathname);
  $("original").hidden = true;
  try {
    await openPdf({ data: await file.arrayBuffer() }, { address: "", name: file.name });
  } catch (error) {
    showStart(describeFailure(error, { isLocal: true }));
  }
}

async function openPdf(source, { address, name, hash = "" }) {
  await loadingTask?.destroy();
  viewer.setDocument(null);
  showLoading(t("Opening the PDF..."));
  const task = getDocument({
    ...source,
    cMapUrl: `${VENDOR}cmaps/`,
    standardFontDataUrl: `${VENDOR}fonts/`,
    wasmUrl: `${VENDOR}wasm/`
  });
  loadingTask = task;
  task.onPassword = askPassword;
  task.onProgress = ({ loaded, total }) => {
    if (loaded < total) {
      $("loading").textContent = t("Opening the PDF: {percent}%", { percent: Math.round(100 * loaded / total) });
    }
  };
  const pdf = await task.promise.catch((error) => {
    // Another PDF was opened meanwhile.
    if (task !== loadingTask) {
      return null;
    }
    throw error;
  });
  if (!pdf) {
    return;
  }

  // Saved words point to the PDF, not to this page.
  logic.pageAddress = address;
  $("start").hidden = true;
  $("loading").hidden = true;
  $("container").hidden = false;
  $("controls").hidden = false;
  $("open-other").hidden = false;
  $("page-count").textContent = t("of {count}", { count: pdf.numPages });
  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = "auto";
    const page = address && sessionStorage.getItem(address);
    if (page || hash) {
      linkService.setHash(page ? `page=${page}` : hash);
    }
    $("container").focus();
  }, { once: true });
  const { info } = await pdf.getMetadata().catch(() => ({}));
  // The language decides which fonts the browser uses. PDF.js measures the
  // selectable text in the PDF's language, so it has to be shown in it too: in
  // that of the menus, a selection would cover the wrong letters.
  $("viewer").lang = info?.Language || "";
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);

  setTitle(getTitle(info) || name);
  if (!await hasText(pdf)) {
    showNotice(t(SCANNED));
  }
}

function setTitle(title) {
  $("title").textContent = title;
  $("title").title = title;
  document.title = title;
}

// Word and others often leave a file name or nothing useful here.
function getTitle(info) {
  const title = typeof info?.Title === "string" ? info.Title.trim() : "";
  return /^(untitled|about:blank|microsoft word - .*|.*\.\w{2,5})$/i.test(title) ? "" : title;
}

// Looks at a few pages, because a cover or an empty page says little.
async function hasText(pdf) {
  const last = pdf.numPages;
  const pages = new Set([1, 2, 3, Math.ceil(last / 2), last].filter((page) => page <= last));
  for (const number of pages) {
    try {
      const { items } = await (await pdf.getPage(number)).getTextContent();
      if (items.some(({ str }) => /\p{L}{2}/u.test(str))) {
        return true;
      }
    } catch {
      // A damaged page, or the PDF was closed.
      return true;
    }
  }
  return false;
}

async function getContentType(url) {
  const request = new AbortController();
  try {
    const response = await fetch(url, { credentials: "include", signal: request.signal });
    return response.headers.get("content-type") || "";
  } catch {
    return "";
  } finally {
    request.abort();
  }
}

function showStart(message = "") {
  setTitle(t("PDF Reader"));
  $("loading").hidden = true;
  $("container").hidden = true;
  $("controls").hidden = true;
  $("open-other").hidden = true;
  $("notice").hidden = true;
  $("password-form").hidden = true;
  $("open-file").hidden = false;
  $("message").textContent = message;
  $("message").hidden = !message;
  $("start").hidden = false;
}

function showLoading(text) {
  showStart();
  $("start").hidden = true;
  $("loading").textContent = text;
  $("loading").hidden = false;
}

function showNotice(text) {
  $("notice").querySelector("span").textContent = text;
  $("notice").hidden = false;
}

function askPassword(answer, reason) {
  answerPassword = answer;
  showStart(reason === PasswordResponses.INCORRECT_PASSWORD
    ? t("That password did not work. Try again.")
    : t("This PDF is protected with a password."));
  $("open-file").hidden = true;
  $("password-form").hidden = false;
  $("password").value = "";
  $("password").focus();
}

$("password-form").addEventListener("submit", (event) => {
  event.preventDefault();
  showLoading(t("Opening the PDF..."));
  answerPassword($("password").value);
});

$("notice").querySelector("button").addEventListener("click", () => {
  $("notice").hidden = true;
});

// Files from the computer.
$("choose").addEventListener("click", () => $("file").click());
$("open-other").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", () => {
  const [file] = $("file").files;
  $("file").value = "";
  if (file) {
    openFile(file);
  }
});
document.addEventListener("dragover", (event) => {
  if (event.dataTransfer.types.includes("Files")) {
    event.preventDefault();
    document.body.classList.add("dropping");
  }
});
document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) {
    document.body.classList.remove("dropping");
  }
});
document.addEventListener("drop", (event) => {
  document.body.classList.remove("dropping");
  const [file] = event.dataTransfer.files;
  if (file) {
    event.preventDefault();
    openFile(file);
  }
});

// Page number and zoom.
eventBus.on("pagechanging", ({ pageNumber }) => {
  $("page").value = pageNumber;
  // Reloading or coming back shows the same page.
  if (logic.pageAddress) {
    sessionStorage.setItem(logic.pageAddress, pageNumber);
  }
});
eventBus.on("pagesinit", () => {
  $("page").value = viewer.currentPageNumber;
});
$("page").addEventListener("change", () => {
  const page = Number($("page").value);
  if (Number.isInteger(page) && page >= 1 && page <= viewer.pagesCount) {
    viewer.currentPageNumber = page;
  }
  $("page").value = viewer.currentPageNumber;
});

eventBus.on("scalechanging", ({ scale }) => {
  $("zoom-fit").textContent = `${Math.round(scale * 100)}%`;
});
$("zoom-in").addEventListener("click", zoomIn);
$("zoom-out").addEventListener("click", zoomOut);
$("zoom-fit").addEventListener("click", fitWidth);
// The browser's own zoom would not change a page that fits the window.
document.addEventListener("keydown", (event) => {
  const action = { "+": zoomIn, "=": zoomIn, "-": zoomOut, 0: fitWidth }[event.key];
  if ((event.ctrlKey || event.metaKey) && !event.altKey && action && viewer.pdfDocument) {
    event.preventDefault();
    action();
  }
});
$("container").addEventListener("wheel", (event) => {
  if (event.ctrlKey) {
    event.preventDefault();
    const delta = Math.max(-50, Math.min(50, event.deltaY));
    viewer.updateScale({
      scaleFactor: Math.exp(-delta / 200),
      origin: [event.clientX, event.clientY],
      drawingDelay: 200
    });
  }
}, { passive: false });

function zoomIn() {
  viewer.increaseScale({ drawingDelay: 200 });
}

function zoomOut() {
  viewer.decreaseScale({ drawingDelay: 200 });
}

function fitWidth() {
  viewer.currentScaleValue = "auto";
}

window.addEventListener("resize", () => {
  if (viewer.currentScaleValue === "auto") {
    fitWidth();
  }
  viewer.update();
});

// The content scripts read web pages; these replacements read a PDF page.
logic.readsPdf = true;

logic.getSelectedText = (win) => {
  const text = String(win.getSelection());
  return logic.normalizeSelectedText(text.includes("\n") ? joinLines(text, readPageText()) : joinLines(text));
};

logic.findSentence = (range) => {
  const selected = readSelection(range);
  if (!selected) {
    return { sentence: "", start: 0 };
  }
  const { before, selected: text, after } = findTextAround(
    selected.pieces, selected.start, selected.end, readPageText()
  );
  return logic.locateSentence(before, text, after);
};

$("viewer").addEventListener("dblclick", () => {
  const selection = getSelection();
  const selected = selection.rangeCount && readSelection(selection.getRangeAt(0));
  const word = selected && findWholeWord(
    selected.pieces, selected.start, selected.end, readPageText()
  );
  // The browser also selects everything the PDF drew in between.
  if (word && Math.abs(word.end.piece - word.start.piece) <= 2) {
    const node = ({ piece }) => selected.spans[piece].firstChild;
    selection.setBaseAndExtent(node(word.start), word.start.offset, node(word.end), word.end.offset);
  }
});

// The pieces of text on the page of a selection and the pages next to it, and
// where the selection starts and ends among them.
function readSelection(range) {
  const element = range.startContainer.parentElement;
  const page = element?.closest(".page");
  if (!page || !element.closest(".textLayer")) {
    return null;
  }
  const spans = [page.previousElementSibling, page, page.nextElementSibling]
    .flatMap((near) => near ? [...near.querySelectorAll(TEXT_PIECES)] : []);
  const selectedSpans = spans.filter((span) => range.intersectsNode(span.firstChild));
  if (!selectedSpans.length) {
    return null;
  }
  const lastSpan = selectedSpans.at(-1);
  return {
    spans,
    pieces: spans.map(readPiece),
    start: {
      piece: spans.indexOf(selectedSpans[0]),
      offset: range.startContainer === selectedSpans[0].firstChild ? range.startOffset : 0
    },
    end: {
      piece: spans.indexOf(lastSpan),
      offset: range.endContainer === lastSpan.firstChild ? range.endOffset : lastSpan.textContent.length
    }
  };
}

// All text shown now, with a line break where the PDF has one.
function readPageText() {
  return [...$("viewer").querySelectorAll(".textLayer :is(span:not(.markedContent), br)")]
    .map((node) => node.nodeName === "BR" ? "\n" : node.textContent)
    .join("");
}

function readPiece(span) {
  const { left, right, top, bottom } = span.getBoundingClientRect();
  return {
    text: span.textContent,
    left,
    right,
    top,
    bottom,
    page: Number(span.closest(".page").dataset.pageNumber),
    extra: Boolean(span.closest('[aria-hidden="true"]'))
  };
}
