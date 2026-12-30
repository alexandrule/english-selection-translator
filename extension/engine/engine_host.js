// Offscreen page that runs the built-in translator. The service worker cannot,
// because it stops when idle and may not start other workers.
import { createEngine } from "./engine.js";
import { listenForPorts } from "./engine_port.js";

// Frees the memory when nobody has translated for a while.
const IDLE_MS = 2 * 60_000;

const engine = createEngine();
let idleTimer = null;

function restartIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => window.close(), IDLE_MS);
}

restartIdleTimer();
listenForPorts(engine, { onActivity: restartIdleTimer });
