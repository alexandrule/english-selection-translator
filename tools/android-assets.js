// Collects the web files of the Android app: the parts of the extension it
// shares and its own from android/web. Usage: node tools/android-assets.js <folder>
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const extension = join(root, "extension");
const own = join(root, "android/web");

const SHARED = [
  "content_logic.js",
  "content_ui.js",
  "content_video.js",
  "engine/brazilian.js",
  "engine/brazilian_words.js",
  "engine/database_cache.js",
  "engine/engine.js",
  "engine/engine_port.js",
  "engine/languages.js",
  "engine/model_store.js",
  "engine/models.js",
  "engine/translation_worker.js",
  "engine/vendor",
  "engine/word_context.js",
  "language_options.js",
  "learn.css",
  "learn.js",
  "learn_logic.js",
  "messages",
  "messages.js",
  "page_text.js",
  "pdf_source.js",
  "platform.js",
  "scheduler.js",
  "service_logic.js",
  "service_worker.js",
  "settings.js",
  "translation_cache.js",
  "vendor",
  "vocabulary_store.js",
  "welcome.css",
  "welcome.js"
];

// What runs inside the web pages of the reader, in this order.
const PAGE_SCRIPTS = [
  "android/web/page_chrome.js",
  "extension/messages.js",
  "extension/messages/popup.js",
  "extension/content_logic.js",
  "extension/content_ui.js",
  "android/web/page_ui.js",
  "extension/content_video.js",
  "extension/content_script.js"
];

export async function buildAndroidAssets(folder) {
  await rm(folder, { recursive: true, force: true });
  for (const file of SHARED) {
    await mkdir(dirname(join(folder, file)), { recursive: true });
    await cp(join(extension, file), join(folder, file), {
      recursive: true,
      // The PDF reader is not part of the app.
      filter: (source) => !source.endsWith("pdfjs")
    });
  }
  await cp(own, join(folder, "app"), {
    recursive: true,
    filter: (source) => !/page_(chrome|ui)\.js$/.test(source)
  });

  const learn = await readFile(join(extension, "learn.html"), "utf8");
  await writeFile(join(folder, "learn.html"), adaptPage(learn));
  await writeFile(join(folder, "app/page.js"), await createPageScript());
}

// Gives a page of the extension the app's chrome.* and look.
export function adaptPage(html) {
  const changed = html.replace("<head>", `<head>
    <script src="/app/chrome_api.js"></script>`).replace("</head>", `  <link rel="stylesheet" href="/app/app.css">
    <script type="module" src="/app/learn_page.js"></script>
  </head>`);
  if (changed.split("/app/").length !== 4) {
    throw new Error("The page has no <head> to add the app's scripts to.");
  }
  return changed;
}

// One function around all scripts, so that they and the page do not get in
// each other's way. Their globals go to an object of their own.
export async function createPageScript() {
  const styles = await readFile(join(extension, "content_styles.css"), "utf8");
  const scripts = await Promise.all(PAGE_SCRIPTS.map((file) => readFile(join(root, file), "utf8")));
  return [
    "(function () {",
    "if (window.selectionTranslatorReader) { return; }",
    "const globalThis = {};",
    `const PAGE_STYLES = ${JSON.stringify(styles)};`,
    ...scripts,
    "})();"
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("Usage: node tools/android-assets.js <folder>");
    process.exit(1);
  }
  await buildAndroidAssets(folder);
}
