// The extension's learn page inside the app: its settings are on the first page.
import { t } from "../page_text.js";

const options = document.querySelector('nav a[href="options.html"]');
options.href = "app/home.html";
options.textContent = t("Home");

// Words may have been saved while the app was behind another one. Android tells
// a page that it is visible again, but not always.
globalThis.appResumed = () => document.dispatchEvent(new Event("visibilitychange"));
