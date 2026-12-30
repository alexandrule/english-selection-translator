// Offscreen page that runs the built-in translator. The service worker cannot,
// because it stops when idle and may not start other workers.
import { createEngine } from "./engine.js";
import { ENGINE_PORT, serveEngine } from "./engine_port.js";

// Frees the memory when nobody has translated for a while.
const IDLE_MS = 2 * 60_000;

const engine = createEngine();
let idleTimer = null;

function restartIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => window.close(), IDLE_MS);
}

restartIdleTimer();
chrome.runtime.onConnect.addListener((port) => {
  // Content scripts have a tab; only the extension itself may use the engine.
  const isOwnPage = port.sender?.id === chrome.runtime.id &&
    (!port.sender.url || port.sender.url.startsWith(chrome.runtime.getURL("")));
  if (port.name === ENGINE_PORT && isOwnPage) {
    serveEngine(port, engine, restartIdleTimer);
  }
});
