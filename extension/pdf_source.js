// Addresses and messages of the PDF reader page.

import "./messages.js";

const { t } = globalThis.SelectionTranslatorMessages;

const SIGN_IN = "Open the original and sign in there, then reload this page. " +
  "If that does not help, download the PDF and drop it here.";

export function getReaderPath(url) {
  return `reader.html?file=${encodeURIComponent(url)}`;
}

// The address can come from any web page, so only these kinds are opened.
export function parsePdfAddress(value) {
  const url = toUrl(value);
  return url && /^(https?|file):$/.test(url.protocol) ? url : null;
}

function toUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function looksLikePdf(value) {
  const url = parsePdfAddress(value);
  return Boolean(url && /\.pdf$/i.test(url.pathname));
}

export function getFileName(value) {
  const name = toUrl(value)?.pathname.split("/").pop() || "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

// error: what PDF.js reported. contentType: what the site sent instead.
export function describeFailure({ name, status } = {}, { isLocal = false, contentType = "" } = {}) {
  if (name === "InvalidPDFException") {
    if (isLocal) {
      return t("This file is not a PDF, or it is damaged. Choose another one.");
    }
    return contentType.startsWith("text/html")
      ? `${t("The site sent a web page instead of the PDF. You may need to sign in.")} ${t(SIGN_IN)}`
      : t("The file at this address is not a PDF, or it is damaged.");
  }
  if (isLocal) {
    return t("Could not read this file. Choose it again.");
  }
  if (status === 401 || status === 403) {
    return `${t("The site did not allow the download. You may need to sign in.")} ${t(SIGN_IN)}`;
  }
  if (status === 404 || status === 410) {
    return t("There is no PDF at this address any more.");
  }
  if (status >= 400) {
    return t("The site could not send the PDF (error {status}). Try again later.", { status });
  }
  return t("Could not download the PDF. Check your internet connection and reload this page, " +
    "or download the PDF and drop it here.");
}

export const UNSUPPORTED_ADDRESS =
  "The reader cannot open this kind of address. Download the PDF, then drop it here.";

export const FILE_ACCESS_NEEDED =
  "Chrome does not let extensions read files on your computer by themselves. " +
  "Choose the PDF or drop it here. To skip this step next time, open chrome://extensions, " +
  "press Details on this extension and turn on “Allow access to file URLs”.";

export const FILES_UNREACHABLE =
  "Safari does not let extensions read files on your computer by themselves. " +
  "Choose the PDF or drop it here.";

export const SCANNED =
  "This PDF looks scanned: its pages are pictures, without text to select. " +
  "A text recognition (OCR) program can make a copy with text.";
