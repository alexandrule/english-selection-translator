// Makes the Xcode project of the app that brings the extension to Safari, on
// this Mac and on iPhone and iPad. Usage, on a Mac: npm run safari
// Another bundle identifier: npm run safari -- com.example.Selection-Translator
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const APP_NAME = "Selection Translator";
const DEFAULT_ID = "app.selectiontranslator.Selection-Translator";
// Apple renamed the tool; older versions of Xcode only have the second name.
const PACKAGERS = ["safari-web-extension-packager", "safari-web-extension-converter"];

export function isBundleId(value) {
  return /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/i.test(value) && !/\.extension$/i.test(value);
}

// Without --ios-only or --macos-only the project has an app for both.
export function getPackagerArguments({ packager, extension, project, bundleId }) {
  return [
    packager, extension,
    "--project-location", project,
    "--app-name", APP_NAME,
    "--bundle-identifier", bundleId,
    "--swift", "--no-open", "--no-prompt", "--force"
  ];
}

// Apple's tool can name the app after its title and only the extension after
// the identifier it was given. Then the app cannot be installed, because the
// extension's identifier has to start with the app's.
export function fixBundleIds(source, bundleId) {
  const prefix = bundleId.slice(0, bundleId.lastIndexOf(".") + 1);
  const pattern = new RegExp(`(?<![\\w.-])${prefix.replaceAll(".", "\\.")}[\\w. -]*\\w`, "g");
  return source.replace(pattern, (id) => /\.Extension$/.test(id) ? `${bundleId}.Extension` : bundleId);
}

export function setVersion(source, version) {
  return source.replace(/(MARKETING_VERSION\s*=\s*)"?[\d.]+"?/g, `$1${version}`);
}

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function findPackager() {
  if (process.platform !== "darwin") {
    stop("This needs a Mac, because the app is built with Apple's Xcode.");
  }
  const read = (...command) => {
    try {
      return execFileSync(command[0], command.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  if (!read("xcodebuild", "-version")) {
    stop([
      "Xcode is missing or not set up yet.",
      "1. Install Xcode from the App Store and open it once. Let it add iOS when it asks.",
      "2. If this message comes back, run: sudo xcode-select -s /Applications/Xcode.app",
      "3. Run this command again."
    ].join("\n"));
  }
  const packager = PACKAGERS.find((name) => read("xcrun", "--find", name));
  if (!packager) {
    stop("This Xcode is too old: it cannot package Safari extensions. Update it in the App Store.");
  }
  return packager;
}

async function listFiles(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

async function main() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const extension = path.join(root, "dist/safari");
  const project = path.join(root, "safari-app");
  const notes = path.join(project, ".packaged.json");
  const packaged = existsSync(notes) ? JSON.parse(await readFile(notes, "utf8")) : {};

  // The same as last time, because Safari ties the saved words to it.
  const bundleId = process.argv[2] || packaged.bundleId || DEFAULT_ID;
  if (!isBundleId(bundleId)) {
    stop(`"${bundleId}" is not a bundle identifier. It looks like com.example.Selection-Translator.`);
  }
  const packager = findPackager();
  execFileSync(process.execPath, [path.join(root, "tools/build.js")], { stdio: "inherit" });

  // The project uses the files in dist/safari where they are. A new project is
  // only needed for new files; it would forget the team chosen in Xcode.
  const next = { bundleId, files: (await readdir(extension)).sort() };
  const isCurrent = isDeepStrictEqual(next, packaged);
  if (!isCurrent) {
    execFileSync("xcrun", getPackagerArguments({ packager, extension, project, bundleId }), { stdio: "inherit" });
  }

  const files = await listFiles(project);
  // Newer versions of Xcode write project.xcproj, older ones project.pbxproj.
  const settings = files.filter((file) => /project\.(pbxproj|xcproj)$/.test(file));
  if (!settings.length) {
    stop(`Apple's tool made no project in ${project}. Its messages are above.`);
  }
  const { version } = JSON.parse(await readFile(path.join(extension, "manifest.json"), "utf8"));
  for (const file of [...settings, ...files.filter((file) => file.endsWith(".swift"))]) {
    const source = await readFile(file, "utf8");
    const fixed = setVersion(fixBundleIds(source, bundleId), version);
    if (fixed !== source) {
      await writeFile(file, fixed);
    }
  }
  await writeFile(notes, JSON.stringify(next));

  const xcodeproj = path.dirname(settings[0]);
  execFileSync("open", [xcodeproj]);
  console.log(isCurrent ? `
Xcode opens with the updated extension. Press Run (the triangle) again.
` : `
Xcode opens. There:
1. Click the blue project icon at the top left, then "Signing & Capabilities".
   For each of the four targets choose your team. A free Apple account is
   enough: add it in Xcode > Settings > Accounts.
2. At the top, choose "${APP_NAME} (macOS)" and "My Mac", or
   "${APP_NAME} (iOS)" and your iPhone, connected by cable.
3. Press Run (the triangle). The README says how to turn the extension on.

If Xcode says the identifier is not available, someone else uses it. Run:
npm run safari -- com.yourname.Selection-Translator
`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
