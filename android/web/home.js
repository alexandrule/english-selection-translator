// The app's first page. welcome.js does the language and its download.
import { createEngineClient } from "../engine/engine_port.js";
import { createVocabularyStore } from "../vocabulary_store.js";

const $ = (id) => document.getElementById(id);
const { android } = globalThis;
const engine = createEngineClient();
const vocabulary = createVocabularyStore();

chrome.storage.onChanged.addListener(refresh);
new MutationObserver(refresh).observe($("try"), { attributes: true });
refresh().then(() => document.body.classList.toggle("returning", !$("ready").hidden));

$("open").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("address").value.trim();
  $("open-error").textContent = !text || android.openAddress(text)
    ? ""
    : "This is not the address of a web page.";
});

$("export").addEventListener("click", async () => {
  try {
    const data = await vocabulary.exportData();
    android.saveFile(`saved-words-${data.exportedAt.slice(0, 10)}.json`, JSON.stringify(data, null, 2));
  } catch (error) {
    $("file-status").textContent = `Could not export: ${error.message}`;
  }
});

$("import").addEventListener("click", () => android.openFile());

// Called by the app.
Object.assign(globalThis, {
  appResumed: refresh,

  fileSaved(isSaved) {
    $("file-status").textContent = isSaved ? "Exported." : "Could not write the file.";
  },

  async fileOpened() {
    try {
      const { added, updated, unchanged, skipped } = await vocabulary.importData(parseJson(android.takeFile()));
      $("file-status").textContent =
        `Imported: ${added} new, ${updated} updated, ${unchanged} already saved, ${skipped} skipped.`;
      chrome.runtime.sendMessage({ type: "VOCABULARY_CHANGED" }).catch(() => {});
    } catch (error) {
      $("file-status").textContent = `Could not import: ${error.message}`;
    }
    refresh();
  }
});

async function refresh() {
  const { targetLang } = await chrome.storage.sync.get("targetLang");
  if (!targetLang) {
    return;
  }
  // Stays once it is there, also while another language is downloaded.
  if ($("ready").hidden && ((await engine.status(targetLang)).downloaded || await vocabulary.count())) {
    $("ready").hidden = false;
  }
  const { due } = await vocabulary.getDueSummary({ lang: targetLang });
  const count = (await vocabulary.listByDue({ lang: targetLang })).length;
  $("word-count").textContent = count
    ? `${count} saved, ${due} to practise now.`
    : "None yet. Press Save next to a translation to keep the word.";
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // importData reports this as a wrong file.
    return null;
  }
}
