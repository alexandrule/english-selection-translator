// The content scripts expect the extension's API. In the app's reader they run
// among the scripts of the page, so there is nothing behind it.
const chrome = {
  runtime: {
    id: "reader",
    onMessage: { addListener() {} },
    sendMessage() {}
  },
  storage: {
    sync: { get: (defaults, callback) => callback(defaults) },
    onChanged: { addListener() {} }
  }
};
