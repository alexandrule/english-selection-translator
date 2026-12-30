// The texts people see. The code holds them in English; the files in messages/
// have them in other languages, found by the English text. A text without a
// translation stays English. Plain scripts, because the content scripts need
// them too: those load only messages/popup.js, pages load messages/all.js.
(function attachSelectionTranslatorMessages(root) {
  if (root.SelectionTranslatorMessages) {
    // The pages with the popup load this as a script and as a module.
    return;
  }

  // Texts with numbers have a form for each of these, separated by "|", as in
  // "1 cuvânt", "2 cuvinte", "20 de cuvinte".
  const FORMS = {
    ro: ["one", "few", "other"],
    pl: ["one", "few", "many", "other"],
    ja: ["other"],
    ko: ["other"],
    vi: ["other"]
  };
  const DEFAULT_FORMS = ["one", "other"];
  const CATALOGS = {};
  const ATTRIBUTES = ["title", "placeholder", "aria-label"];
  let language = "en";

  function addTexts(target, texts) {
    CATALOGS[target] = { ...CATALOGS[target], ...texts };
  }

  // menuLang is the choice in the options. Without one, the browser's language
  // decides, then the language people translate into.
  function pickLanguage({ menuLang, targetLang, uiLanguage } = {}) {
    if (menuLang === "en" || CATALOGS[menuLang]) {
      return menuLang;
    }
    return [uiLanguage, targetLang]
      .map((tag) => String(tag || "").split("-")[0])
      .find((candidate) => CATALOGS[candidate]) || "en";
  }

  function setLanguage(settings) {
    language = pickLanguage(settings);
    return language;
  }

  function getLanguage() {
    return language;
  }

  // Values fill the {names} in the text; `count` also picks the form.
  function t(text, values = {}) {
    const catalog = CATALOGS[language] || {};
    const isTranslated = Object.hasOwn(catalog, text);
    const found = isTranslated ? catalog[text] : text;
    const form = "count" in values ? pickForm(found, values.count, isTranslated ? language : "en") : found;
    return form.replace(/\{(\w+)\}/g, (name, key) => {
      const value = values[key] ?? name;
      if (key === "language" && language === "vi") {
        // A small letter inside a sentence.
        return value.replace(/^Tiếng /, "tiếng ");
      }
      // 1.5 is 1,5 in Romanian.
      return typeof value === "number" ? value.toLocaleString(language, { useGrouping: false }) : value;
    });
  }

  function pickForm(text, count, locale) {
    const forms = text.split("|");
    // The rules say "0 palavra", but people write "0 palavras".
    const name = locale === "pt" && count === 0 ? "other" : new Intl.PluralRules(locale).select(count);
    return forms[(FORMS[locale] || DEFAULT_FORMS).indexOf(name)] ?? forms.at(-1);
  }

  // Puts the texts of an extension page into the language of the menus.
  function translatePage(document) {
    document.documentElement.lang = language === "pt" ? "pt-BR" : language;
    if (!CATALOGS[language]) {
      return;
    }
    const translate = (value) => value.replace(/\S(?:[\s\S]*\S)?/, (text) => t(text.replace(/\s+/g, " ")));
    document.title = translate(document.title);
    // 1 | 4: elements and text nodes.
    const walker = document.createTreeWalker(document.body, 1 | 4);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === 3) {
        // Examples in English stay as they are.
        if (!node.parentElement.closest("body [lang=en], script, style")) {
          node.data = translate(node.data);
        }
        continue;
      }
      for (const name of ATTRIBUTES.filter((attribute) => node.hasAttribute(attribute))) {
        node.setAttribute(name, translate(node.getAttribute(name)));
      }
    }
  }

  root.SelectionTranslatorMessages = {
    CATALOGS, addTexts, getLanguage, pickLanguage, setLanguage, t, translatePage
  };
})(globalThis);
