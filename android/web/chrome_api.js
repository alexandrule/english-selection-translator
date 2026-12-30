// The part of the extension's chrome.* API that its files use, for the app's own
// pages. They are separate WebViews with one origin, which no web page has:
// messages go over a BroadcastChannel and settings into localStorage. One page,
// background.html, runs the extension's background worker with the engine.
(function installChromeApi() {
  const { android } = globalThis;
  const BACKGROUND = "background";
  const START_TIMEOUT_MS = 20_000;
  const isBackground = location.pathname === "/app/background.html";
  const ownId = isBackground ? BACKGROUND : crypto.randomUUID();
  const channel = new BroadcastChannel("app");
  const ports = new Map();
  const requests = new Map();
  // Changes when the background page was closed and opened again.
  const session = crypto.randomUUID();
  const waiting = new Set();
  let lastError;

  function createEvent() {
    const listeners = new Set();
    return {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
      hasListener: (listener) => listeners.has(listener),
      // Calls all of them and returns what they returned.
      emit: (...args) => [...listeners].map((listener) => listener(...args))
    };
  }

  function post(to, message) {
    channel.postMessage({ ...message, from: ownId, to });
  }

  // The callback form of the API reports errors in chrome.runtime.lastError.
  function answer(promise, callback) {
    if (typeof callback !== "function") {
      return promise;
    }
    promise.then((value) => callback(value), (error) => {
      lastError = { message: error.message };
      try {
        callback();
      } finally {
        lastError = undefined;
      }
    });
    return undefined;
  }

  // Android closes the background page when the app is not in use.
  function startBackground() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(ready);
        reject(new Error("The translator did not start."));
      }, START_TIMEOUT_MS);
      function ready() {
        clearTimeout(timer);
        resolve();
      }
      waiting.add(ready);
      android?.startBackground();
      post(BACKGROUND, { type: "hello" });
    });
  }

  // Messages.

  const onMessage = createEvent();

  function sendMessage(message, callback) {
    return answer(startBackground().then(() => new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      requests.set(id, { resolve, reject });
      post(BACKGROUND, { type: "request", id, message, url: location.href });
    })), callback);
  }

  function handleRequest({ from, id, message, url }) {
    let answered = false;
    const sendResponse = (response) => {
      if (!answered) {
        answered = true;
        post(from, { type: "response", id, response });
      }
    };
    const results = onMessage.emit(message, { id: chrome.runtime.id, url }, sendResponse);
    if (!results.includes(true)) {
      sendResponse();
    }
  }

  // Ports.

  const onConnect = createEvent();

  function createPort(id, other, name, sender) {
    const port = {
      name,
      sender,
      onMessage: createEvent(),
      onDisconnect: createEvent(),
      postMessage(message) {
        if (ports.get(id) !== entry) {
          throw new Error("The connection is closed.");
        }
        entry.send({ type: "message", port: id, message });
      },
      disconnect() {
        if (ports.delete(id)) {
          entry.send({ type: "disconnect", port: id });
        }
      }
    };
    const entry = { port, send: (message) => post(other, message) };
    ports.set(id, entry);
    return entry;
  }

  function closePort(id) {
    const { port } = ports.get(id) || {};
    if (port) {
      ports.delete(id);
      port.onDisconnect.emit(port);
    }
  }

  function connect({ name }) {
    const id = crypto.randomUUID();
    const entry = createPort(id, BACKGROUND, name);
    const { send } = entry;
    const queue = [];
    entry.send = (message) => queue.push(message);
    startBackground().then(() => {
      send({ type: "connect", port: id, name, url: location.href });
      queue.forEach(send);
      entry.send = send;
    }, () => closePort(id));
    return entry.port;
  }

  channel.addEventListener("message", ({ data }) => {
    if (data.to !== ownId && data.to !== "all") {
      return;
    }
    switch (data.type) {
      case "hello":
        if (document.readyState === "complete") {
          post(data.from, { type: "ready", session });
        }
        return;
      case "ready":
        handleReady(data.session);
        return;
      case "request":
        handleRequest(data);
        return;
      case "response":
        requests.get(data.id)?.resolve(data.response);
        requests.delete(data.id);
        return;
      case "connect":
        onConnect.emit(createPort(data.port, data.from, data.name, {
          id: chrome.runtime.id,
          url: data.url
        }).port);
        return;
      case "message":
        ports.get(data.port)?.port.onMessage.emit(data.message);
        return;
      case "disconnect":
        closePort(data.port);
    }
  });

  let backgroundSession = null;

  function handleReady(current) {
    if (backgroundSession && backgroundSession !== current) {
      // The old background page is gone, and nothing will answer these.
      [...ports.keys()].forEach(closePort);
      requests.forEach(({ reject }) => reject(new Error("The translator was closed.")));
      requests.clear();
    }
    backgroundSession = current;
    waiting.forEach((ready) => ready());
    waiting.clear();
  }

  if (isBackground) {
    // By then its scripts listen.
    addEventListener("load", () => post("all", { type: "ready", session }));
  }

  // Settings.

  const onChanged = createEvent();

  function createArea(area) {
    const read = () => JSON.parse(localStorage.getItem(area) || "{}");
    const write = (items) => {
      const previous = localStorage.getItem(area);
      const next = JSON.stringify(items);
      localStorage.setItem(area, next);
      reportChanges(area, previous, next);
    };
    return {
      get(keys, callback) {
        const items = read();
        const defaults = typeof keys === "string" || Array.isArray(keys)
          ? Object.fromEntries([keys].flat().map((key) => [key, undefined]))
          : keys || items;
        const found = Object.entries(defaults)
          .map(([key, value]) => [key, Object.hasOwn(items, key) ? items[key] : value])
          .filter(([, value]) => value !== undefined);
        return answer(Promise.resolve(Object.fromEntries(found)), callback);
      },
      set(items, callback) {
        write({ ...read(), ...items });
        return answer(Promise.resolve(), callback);
      },
      remove(keys, callback) {
        const removed = [keys].flat();
        write(Object.fromEntries(Object.entries(read()).filter(([key]) => !removed.includes(key))));
        return answer(Promise.resolve(), callback);
      }
    };
  }

  function reportChanges(area, previous, next) {
    const before = JSON.parse(previous || "{}");
    const after = JSON.parse(next || "{}");
    const changes = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
        changes[key] = { oldValue: before[key], newValue: after[key] };
      }
    }
    if (Object.keys(changes).length) {
      onChanged.emit(changes, area);
    }
  }

  // Another page changed them.
  addEventListener("storage", ({ key, oldValue, newValue }) => {
    if (key === "sync" || key === "local") {
      reportChanges(key, oldValue, newValue);
    }
  });

  // Things of a browser that the app has no use for: the toolbar button, its
  // menu and alarms.
  function ignore(...args) {
    return answer(Promise.resolve(), args.at(-1));
  }

  globalThis.chrome = {
    runtime: {
      id: "app",
      get lastError() {
        return lastError;
      },
      getURL: (path) => new URL(path, `${location.origin}/`).href,
      sendMessage,
      connect,
      onMessage,
      onConnect,
      onInstalled: createEvent(),
      onStartup: createEvent()
    },
    storage: { sync: createArea("sync"), local: createArea("local"), onChanged },
    i18n: { getUILanguage: () => navigator.language },
    // The app reaches what it needs without asking for it.
    permissions: { contains: async () => true, request: async () => true },
    action: {
      onClicked: createEvent(),
      setBadgeText: ignore,
      setBadgeTextColor: ignore,
      setBadgeBackgroundColor: ignore,
      setTitle: ignore
    },
    alarms: { onAlarm: createEvent(), create: ignore, clear: ignore },
    contextMenus: { onClicked: createEvent(), create: ignore, remove: ignore }
  };
})();
