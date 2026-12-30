import { createEngineClient } from "./engine/engine_port.js";
import { LANGUAGES, getLanguageLabel, getLanguageName, guessLanguage } from "./engine/languages.js";
import { getDownloadSize } from "./engine/model_store.js";
import { fillLanguageOptions } from "./language_options.js";
import { getLanguage, t } from "./page_text.js";

const $ = (id) => document.getElementById(id);
const engine = createEngineClient();
const button = $("setup").querySelector("button");

const { targetLang } = await chrome.storage.sync.get("targetLang");
fillLanguageOptions(
  $("language"),
  targetLang || guessLanguage([...navigator.languages, chrome.i18n.getUILanguage()])
);
let hasAccess = await mayUseSites("contains");
await showSize();
$("language").addEventListener("change", showSize);

$("setup").addEventListener("submit", async (event) => {
  event.preventDefault();
  const language = $("language").value;
  if (!language) {
    return;
  }
  if (!hasAccess) {
    // Asked first, because Safari accepts the question only right after a press.
    hasAccess = await mayUseSites("request");
  }
  await chrome.storage.sync.set({ targetLang: language, provider: "local" });
  setBusy(true);
  $("status").textContent = t("Getting {language} ready...", { language: getName(language) });
  const result = await engine.download(language, {
    onProgress({ loaded, total }) {
      $("progress").value = loaded / total;
    }
  });
  setBusy(false);
  if (!result.ok) {
    $("status").textContent = hasAccess
      ? t("Could not download the language. Check your internet connection and try again.")
      : t("The extension needs your permission to use websites, also to download the language. " +
        "Press Start again and allow it, or allow it in the browser's settings for extensions.");
    return;
  }
  $("status").textContent = t("Ready. {label} now works offline too.", {
    label: getLanguageLabel(language, getLanguage()),
    language: getName(language)
  });
  $("size").textContent = "";
  $("button-label").textContent = language.split("-")[0].toUpperCase();
  $("try").hidden = false;
});

// Some browsers let the person choose the sites an extension may use. That
// includes the one the languages come from.
async function mayUseSites(action) {
  try {
    return await chrome.permissions[action]({ origins: ["<all_urls>"] });
  } catch {
    return false;
  }
}

function getName(language) {
  return getLanguageName(language, getLanguage());
}

function setBusy(busy) {
  button.disabled = busy;
  $("language").disabled = busy;
  $("progress").hidden = !busy;
}

async function showSize() {
  const language = $("language").value;
  $("try").hidden = true;
  $("status").textContent = "";
  if (!LANGUAGES.includes(language)) {
    $("size").textContent = "";
    return;
  }
  const { downloaded } = await engine.status(language);
  $("size").textContent = downloaded
    ? t("Already on this device.")
    : t("Free, no account. A one-time download of {size} MB, then it works offline.", {
      size: Math.round(getDownloadSize(language) / 1e6)
    });
}
