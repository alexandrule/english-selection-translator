// The app's first page. welcome.js does the language and its download.
import { createEngineClient } from "../engine/engine_port.js";
import { t } from "../page_text.js";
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
    : t("This is not the address of a web page.");
});

$("export").addEventListener("click", async () => {
  try {
    const data = await vocabulary.exportData();
    android.saveFile(`saved-words-${data.exportedAt.slice(0, 10)}.json`, JSON.stringify(data, null, 2));
  } catch (error) {
    $("file-status").textContent = t("Could not export: {problem}", { problem: t(error.message) });
  }
});

$("import").addEventListener("click", () => android.openFile());

// Called by the app.
Object.assign(globalThis, {
  appResumed: refresh,

  fileSaved(isSaved) {
    $("file-status").textContent = isSaved ? t("Exported.") : t("Could not write the file.");
  },

  async fileOpened() {
    try {
      $("file-status").textContent = t(
        "Imported: {added} new, {updated} updated, {unchanged} already saved, {skipped} skipped.",
        await vocabulary.importData(parseJson(android.takeFile()))
      );
      chrome.runtime.sendMessage({ type: "VOCABULARY_CHANGED" }).catch(() => {});
    } catch (error) {
      $("file-status").textContent = t("Could not import: {problem}", { problem: t(error.message) });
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
    ? t("{count} saved, {due} to practise now.", { count, due })
    : t("None yet. Press Save next to a translation to keep the word.");
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // importData reports this as a wrong file.
    return null;
  }
}
