// Shared by the service worker and the options page.
// An empty model or effort means "use the CLI's own default" (no flag is passed).

export const DEFAULT_SETTINGS = {
  provider: "codex",
  claudeModel: "haiku",
  claudeEffort: "low",
  codexModel: "",
  codexEffort: "low",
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
  const provider = merged.provider === "claude" ? "claude" : "codex";
  return {
    provider,
    model: String(merged[`${provider}Model`] || "").trim(),
    effort: String(merged[`${provider}Effort`] || "").trim()
  };
}
