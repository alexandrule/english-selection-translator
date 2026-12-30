// For the extension's own pages: importing this waits until the page is in the
// language of the menus. The service worker cannot wait like this, so modules it
// shares with the pages use messages.js.
import "./messages/all.js";

const { getLanguage, setLanguage, t, translatePage } = globalThis.SelectionTranslatorMessages;

const settings = await chrome.storage.sync.get(["menuLang", "targetLang"]).catch(() => ({}));
setLanguage({ ...settings, uiLanguage: chrome.i18n.getUILanguage() });
translatePage(document);

export { getLanguage, t };
