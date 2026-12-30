// The extension's learn page inside the app: its settings are on the first page.
const options = document.querySelector('nav a[href="options.html"]');
options.href = "app/home.html";
options.textContent = "Home";

// Words may have been saved while the app was behind another one. Android tells
// a page that it is visible again, but not always.
globalThis.appResumed = () => document.dispatchEvent(new Event("visibilitychange"));
