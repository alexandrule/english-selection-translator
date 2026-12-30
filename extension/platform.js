// What this browser's build of the extension can do. The build says so itself,
// in its manifest, so nothing here guesses from the browser's name.

export function isSafariBuild({ chrome = globalThis.chrome } = {}) {
  return Boolean(chrome.runtime.getManifest?.().browser_specific_settings?.safari);
}

// Claude and Codex run on the computer, behind a native host. Without the
// permission for it the browser leaves this function out.
export function hasNativeHost({ chrome = globalThis.chrome } = {}) {
  return typeof chrome.runtime.connectNative === "function";
}
