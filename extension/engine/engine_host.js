// Offscreen page that runs the built-in translator. The service worker cannot,
// because it stops when idle and may not start other workers.
import { createEngine } from "./engine.js";
import { IDLE_MS, listenForPorts } from "./engine_port.js";

const engine = createEngine();
let idleTimer = null;

function restartIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => window.close(), IDLE_MS);
}

restartIdleTimer();
listenForPorts(engine, { onActivity: restartIdleTimer });
