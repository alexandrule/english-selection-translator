// Shared by the service worker and the options page.
// An empty model or effort means "use the CLI's own default" (no flag is passed).

export const DEFAULT_SETTINGS = {
  // "local" is the built-in translator.
  provider: "local",
  targetLang: "ro",
  // Of the texts in the extension itself: "en", "ro" or "" for automatic.
  menuLang: "",
  claudeModel: "haiku",
  claudeEffort: "low",
  codexModel: "",
  codexEffort: "low",
  // Words in the subtitles of videos can be clicked.
  translateSubtitles: true,
  // Ask the provider about each saved word in the background.
  explainSavedWords: true
};

export const EFFORT_OPTIONS = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh", "max"]
};

export const MODEL_SUGGESTIONS = {
  claude: ["haiku", "sonnet", "opus"],
  codex: []
};

export function getProviderOptions(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  const provider = ["claude", "codex"].includes(merged.provider) ? merged.provider : "local";
  return {
    provider,
    targetLang: merged.targetLang || DEFAULT_SETTINGS.targetLang,
    model: String(merged[`${provider}Model`] || "").trim(),
    effort: String(merged[`${provider}Effort`] || "").trim()
  };
}
