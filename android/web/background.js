// The page nobody sees: runs the extension's background worker with the engine.
import { MODELS_URL } from "../engine/models.js";
import { createVocabularyStore } from "../vocabulary_store.js";
import { createWordsBackup } from "./words_backup.js";
import "../service_worker.js";

// Mozilla's storage does not let other websites read the models, and the app's
// pages may only reach their own address. The app downloads them behind it.
const fetchFile = globalThis.fetch;
globalThis.fetch = (url, options) =>
  fetchFile(String(url).replace(`${MODELS_URL}/`, "/downloads/"), options);

const backup = createWordsBackup(globalThis.android, createVocabularyStore());
await backup.restore();
chrome.runtime.onMessage.addListener((message) => {
  if (["SAVE_WORD", "VOCABULARY_CHANGED"].includes(message?.type)) {
    backup.schedule();
  }
});
