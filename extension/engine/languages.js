import { MODELS } from "./models.js";

export const LANGUAGES = Object.keys(MODELS);

// "Romanian" for "ro", as used in the interface and in provider prompts.
export function getLanguageName(language, locale = "en") {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(language) || language;
  } catch {
    return language;
  }
}

// "română (Romanian)", so people find their language in either spelling.
export function getLanguageLabel(language, locale = "en") {
  const name = getLanguageName(language, locale);
  const ownName = getLanguageName(language, language);
  return ownName === name ? name : `${ownName} (${name})`;
}

// The best available match for the browser's languages, or "".
export function guessLanguage(preferred, available = LANGUAGES) {
  for (const tag of preferred) {
    let locale;
    try {
      locale = new Intl.Locale(tag).maximize();
    } catch {
      continue;
    }
    // "no" is what older systems call Norwegian Bokmål, "tl" Filipino.
    const language = { no: "nb", tl: "fil" }[locale.language] || locale.language;
    const match = [language, `${language}-${locale.script}`]
      .find((candidate) => available.includes(candidate));
    if (match) {
      return match;
    }
  }
  return "";
}
