import { LANGUAGES, getLanguageLabel, getLanguageName } from "./engine/languages.js";

// Sorted by English name; an unknown choice asks the user to pick.
export function fillLanguageOptions(select, selected) {
  if (!LANGUAGES.includes(selected)) {
    select.append(new Option("Choose your language", "", true, true));
    select.options[0].disabled = true;
  }
  for (const language of [...LANGUAGES].sort((a, b) =>
    getLanguageName(a).localeCompare(getLanguageName(b), "en"))) {
    select.append(new Option(getLanguageLabel(language), language, false, language === selected));
  }
}
