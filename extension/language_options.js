import { getLanguage, t } from "./page_text.js";
import { LANGUAGES, getLanguageLabel, getLanguageName } from "./engine/languages.js";

// Sorted by name; an unknown choice asks the user to pick.
export function fillLanguageOptions(select, selected) {
  if (!LANGUAGES.includes(selected)) {
    select.append(new Option(t("Choose your language"), "", true, true));
    select.options[0].disabled = true;
  }
  const locale = getLanguage();
  for (const language of [...LANGUAGES].sort((a, b) =>
    getLanguageName(a, locale).localeCompare(getLanguageName(b, locale), locale))) {
    select.append(new Option(getLanguageLabel(language, locale), language, false, language === selected));
  }
}
