import { fillLanguageOptions } from "./language_options.js";
import { t } from "./page_text.js";
import { hasNativeHost } from "./platform.js";
import { DEFAULT_SETTINGS, EFFORT_OPTIONS, MODEL_SUGGESTIONS } from "./settings.js";
import { createVocabularyStore } from "./vocabulary_store.js";

const form = document.querySelector("#settings-form");
const provider = document.querySelector("#provider");
const menuLang = document.querySelector("#menu-lang");
const targetLang = document.querySelector("#target-lang");
const status = document.querySelector("#status");
const diagnosticsButton = document.querySelector("#run-diagnostics");
const diagnosticsOutput = document.querySelector("#diagnostics-output");
const clearCacheButton = document.querySelector("#clear-cache");
const cacheSize = document.querySelector("#cache-size");
const explainSavedWords = document.querySelector("#explain-saved-words");
const translateSubtitles = document.querySelector("#translate-subtitles");
const vocabulary = createVocabularyStore();
const vocabularySize = document.querySelector("#vocabulary-size");
const vocabularyStatus = document.querySelector("#vocabulary-status");
const exportButton = document.querySelector("#export-words");
const importButton = document.querySelector("#import-words");
const importFile = document.querySelector("#import-file");
const fields = {
  claudeModel: document.querySelector("#claude-model"),
  claudeEffort: document.querySelector("#claude-effort"),
  codexModel: document.querySelector("#codex-model"),
  codexEffort: document.querySelector("#codex-effort")
};

if (!hasNativeHost()) {
  // Nothing to choose from.
  provider.hidden = true;
  document.querySelector("[for=provider]").hidden = true;
  // Only their translations are kept.
  document.querySelector(".cache").hidden = true;
}
fillEffortOptions(fields.claudeEffort, EFFORT_OPTIONS.claude);
fillEffortOptions(fields.codexEffort, EFFORT_OPTIONS.codex);
for (const model of MODEL_SUGGESTIONS.claude) {
  const option = document.createElement("option");
  option.value = model;
  document.querySelector("#claude-models").append(option);
}

chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
  provider.value = hasNativeHost() ? settings.provider : "local";
  fillLanguageOptions(targetLang, settings.targetLang);
  menuLang.value = settings.menuLang;
  menuLang.dataset.saved = menuLang.value;
  explainSavedWords.checked = settings.explainSavedWords;
  translateSubtitles.checked = settings.translateSubtitles;
  for (const [name, field] of Object.entries(fields)) {
    field.value = settings[name] ?? "";
  }
  showProviderSettings();
});

provider.addEventListener("change", showProviderSettings);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  chrome.storage.sync.set(readForm(), () => {
    if (menuLang.value !== menuLang.dataset.saved) {
      // Shows this page in the new language too.
      window.location.reload();
      return;
    }
    status.textContent = t("Saved");
    window.setTimeout(() => {
      status.textContent = "";
    }, 1500);
  });
});

clearCacheButton.addEventListener("click", async () => {
  clearCacheButton.disabled = true;
  try {
    await sendRuntimeMessageWithTimeout({ type: "CLEAR_TRANSLATION_CACHE" }, 5_000);
    cacheSize.textContent = t("Cache cleared.");
  } catch (error) {
    cacheSize.textContent = t("Could not clear cache: {problem}", { problem: t(error.message) });
  } finally {
    clearCacheButton.disabled = false;
  }
});

refreshCacheSize();

exportButton.addEventListener("click", async () => {
  try {
    const data = await vocabulary.exportData();
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `saved-words-${data.exportedAt.slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    vocabularyStatus.textContent = t("Exported {count} word.|Exported {count} words.", {
      count: data.words.length
    });
  } catch (error) {
    vocabularyStatus.textContent = t("Could not export: {problem}", { problem: t(error.message) });
  }
});

importButton.addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async () => {
  const [file] = importFile.files;
  if (!file) {
    return;
  }
  importButton.disabled = true;
  try {
    const counts = await vocabulary.importData(parseJson(await file.text()));
    vocabularyStatus.textContent = t(
      "Imported: {added} new, {updated} updated, {unchanged} already saved, {skipped} skipped.",
      counts
    );
    await refreshVocabularySize();
    chrome.runtime.sendMessage({ type: "VOCABULARY_CHANGED" }).catch(() => {});
  } catch (error) {
    vocabularyStatus.textContent = t("Could not import: {problem}", { problem: t(error.message) });
  } finally {
    importFile.value = "";
    importButton.disabled = false;
  }
});

refreshVocabularySize();

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // importData reports this as a wrong file.
    return null;
  }
}

async function refreshVocabularySize() {
  try {
    vocabularySize.textContent = t(
      "{count} word saved on this device.|{count} words saved on this device.",
      { count: await vocabulary.count() }
    );
  } catch (error) {
    vocabularySize.textContent = t("Could not read saved words: {problem}", { problem: t(error.message) });
  }
}

function readForm() {
  const settings = {
    provider: provider.value,
    targetLang: targetLang.value,
    menuLang: menuLang.value,
    explainSavedWords: explainSavedWords.checked,
    translateSubtitles: translateSubtitles.checked
  };
  for (const [name, field] of Object.entries(fields)) {
    settings[name] = field.value.trim();
  }
  return settings;
}

function showProviderSettings() {
  for (const fieldset of document.querySelectorAll(".provider-settings")) {
    fieldset.hidden = fieldset.dataset.provider !== provider.value;
  }
  document.querySelector("#cli-settings").hidden = provider.value === "local";
}

function fillEffortOptions(select, efforts) {
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = t("CLI default");
  select.append(defaultOption);
  for (const effort of efforts) {
    const option = document.createElement("option");
    option.value = effort;
    option.textContent = effort;
    select.append(option);
  }
}

async function refreshCacheSize() {
  try {
    const result = await sendRuntimeMessageWithTimeout(
      { type: "GET_TRANSLATION_CACHE_SIZE" },
      5_000
    );
    if (result?.ok) {
      cacheSize.textContent = t(
        "{count} saved translation, reused instantly and kept on this device.|" +
        "{count} saved translations, reused instantly and kept on this device.",
        { count: result.size }
      );
    }
  } catch {
    // Keep the static hint.
  }
}

diagnosticsButton.addEventListener("click", async () => {
  diagnosticsButton.disabled = true;
  diagnosticsOutput.textContent = "1. Pinging service worker...\n";

  try {
    const ping = await sendRuntimeMessageWithTimeout(
      { type: "PING_TRANSLATOR_WORKER" },
      5_000
    );
    appendDiagnostic("Worker ping", ping);

    diagnosticsOutput.textContent += '\n2. Translating "hello"...\n';
    const bridge = await sendRuntimeMessageWithTimeout(
      {
        type: "RUN_BRIDGE_DIAGNOSTIC",
        provider: provider.value,
        model: fields[`${provider.value}Model`]?.value.trim(),
        effort: fields[`${provider.value}Effort`]?.value,
        nativeTimeoutMs: 30_000
      },
      35_000
    );
    appendDiagnostic("Translation test", bridge);
  } catch (error) {
    appendDiagnostic("Diagnostic failure", {
      ok: false,
      errorCode: error.code || "DIAGNOSTIC_TIMEOUT",
      message: error.message
    });
  } finally {
    diagnosticsButton.disabled = false;
  }
});

function sendRuntimeMessageWithTimeout(message, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      const error = new Error(`No response after ${timeoutMs}ms.`);
      error.code = "DIAGNOSTIC_TIMEOUT";
      reject(error);
    }, timeoutMs);

    chrome.runtime.sendMessage(message, (result) => {
      window.clearTimeout(timer);
      const error = chrome.runtime.lastError;
      if (error) {
        const runtimeError = new Error(error.message);
        runtimeError.code = "RUNTIME_MESSAGE_ERROR";
        reject(runtimeError);
        return;
      }
      resolve(result);
    });
  });
}

function appendDiagnostic(label, value) {
  diagnosticsOutput.textContent += `${label}:\n${JSON.stringify(value, null, 2)}\n`;
}
