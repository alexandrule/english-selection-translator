# English Selection Translator

Select English text on any web page and click the button next to it to read it in your language. An extension for Chrome, Firefox and Safari: free, works offline and needs no account.

## Install

1. Get this repository, then open `chrome://extensions` in Chrome 116 or newer.
2. Turn on Developer mode, click `Load unpacked` and choose the `extension/` folder.
3. On the page that opens, choose your language and press `Start`. This downloads the language once, 14 to 38 MB.

Tabs that were already open need a refresh before the button appears in them.

For Firefox 140 or newer, run `npm run build`, open `about:debugging#/runtime/this-firefox`, click `Load Temporary Add-on` and choose `dist/firefox/manifest.json`. Firefox removes it when it closes, until the add-on is signed by Mozilla. The same command writes a zip per browser; `selection-translator-chrome-store-….zip` is the one for the Chrome Web Store, without Claude and Codex, which need a program from this repository. They work in Chrome only. The texts, pictures and answers for the store are in `store/`; the privacy policy is [PRIVACY.md](PRIVACY.md).

For Safari on iPhone, iPad and Mac, see [Safari](#safari).

## How It Translates

The built-in translator runs on your computer: [Bergamot](https://github.com/browsermt/bergamot-translator), the engine behind Firefox's translations, compiled to WebAssembly, with Mozilla's models from English into 57 languages. The text you select never leaves the computer.

- A word is translated in its sentence, so "bank" in "the bank of the river" becomes the right word. The popup shows the translated sentence with the word highlighted. When the engine cannot tell which word of the translation matches, the popup shows the whole sentence.
- Longer text appears piece by piece, up to 10,000 characters at a time.
- Models come from Mozilla's public storage, are checked against the SHA-256 in `extension/engine/models.js` and are kept in the browser's cache storage, in Safari in a database. `node tools/update-models.js` writes that file again from Mozilla's current list.
- In Chrome the engine runs in an offscreen document that closes after 2 minutes without use, which frees its memory (about 300 MB). In Firefox and Safari it runs in the background page.
- Idioms are often translated word for word. Claude and Codex do better there.

## Safari

Safari takes extensions only inside an app. Apple's Xcode makes that app from this repository, on a Mac. It needs Safari 26 or newer, because older versions refuse to run the translation engine.

1. Install Xcode from the App Store and open it once. Let it add iOS when it asks.
2. Run `npm run safari`. It builds `dist/safari`, makes the project in `safari-app/` and opens it in Xcode.
3. In Xcode, add your Apple account under Settings > Accounts. Then click the blue project icon, open `Signing & Capabilities` and choose your team for each of the four targets.
4. At the top, choose `Selection Translator (iOS)` and your iPhone or iPad, connected by cable, or `Selection Translator (macOS)` and `My Mac`. Press Run.

On the iPhone or iPad:

1. Turn on Settings > Privacy & Security > Developer Mode, which appears once the device was connected to Xcode, and press Run again.
2. If the app does not open, trust your account under Settings > General > VPN & Device Management.
3. Turn on the extension under Settings > Apps > Safari > Extensions.
4. In Safari, tap the button next to the address, then `Selection Translator`. Choose your language, press `Start` and allow the extension on every website. Without that, Safari also blocks the download of the language.
5. Long-press a word on any page and tap the button below it.

On a Mac, turn on the extension in Safari > Settings > Extensions, then click its icon in the toolbar.

With a free Apple account the app stops on an iPhone or iPad after 7 days; press Run again to renew it. The [Apple Developer Program](https://developer.apple.com/programs/) removes this limit and is needed for TestFlight and the App Store. Members can also upload the zip that `npm run build` writes to App Store Connect, which makes the app without a Mac.

What is different in Safari:

- Claude and Codex are not offered, because Safari cannot start programs on the computer.
- iPhone and iPad have no right-click menu entry, and extensions cannot read local files by themselves: choose the PDF in the reader.
- An iPhone plays many videos in its own full-screen player, where subtitles cannot be clicked. Players that play inside the page work.
- The engine needs about 300 MB of memory, or 600 MB for Japanese, Korean and Chinese. An older iPhone may stop it for that; the next translation starts it again. Safari closes it after about half a minute without use.
- Your saved words can be lost when the app is removed or signed by another account. Export them first.

To update, pull the new code, run `npm run safari` and press Run.

## Phones and Touch Screens

Long-press a word and tap the button below it. On a phone the popup is a sheet at the bottom of the screen, or at the top when the word is in the lower half. The button and popup keep their size when the page is zoomed or shown shrunk.

## Android App

Chrome for Android runs no extensions, so `android/` holds an app with the same translator, popup and saved words. It needs Android 8 or newer with an up-to-date Android System WebView, has no ads or tracking and asks for no permission but the internet.

- In any app, select text and choose `Translate offline` in the menu that appears. The translation opens in a sheet over that app. Android passes on only the selected text, so a single word is translated without its sentence, and the sheet says so. Select the whole sentence and tap a word in the sheet to get its meaning there.
- Share a page from your browser to the app, or type its address, to read it in the app. There a long-pressed word is translated in its sentence, and the words of video subtitles can be tapped, as with the extension. You are not signed in there as in your browser.
- The first screen has the language, the saved words with their practice, and `Export` and `Import`, which use the same file as the extension.

Everything but the web pages works offline once the language is downloaded. The translator takes 250 to 550 MB of memory. It stops after 2 minutes without use, or 1 minute after you leave the app.

To build it, install the Android SDK (platform 36), set `ANDROID_HOME` and run:

```bash
./android/gradlew -p android assembleDebug   # android/app/build/outputs/apk/debug/app-debug.apk
./android/gradlew -p android testDebugUnitTest lintDebug
```

The build needs Java 17 and Node.js 20 or newer. It copies the shared files from `extension/`; the app's own pages are in `android/web/`. The first build downloads from `services.gradle.org` (which leads to GitHub), `dl.google.com` and `repo.maven.apache.org`. `assembleRelease` gives an unsigned APK, about 2 MB; there is no signing key in this repository.

The app's pages have an address of their own, `https://selection-translator.invalid`, which exists only inside the app. A small `chrome.*` replacement, `android/web/chrome_api.js`, connects them, and the extension's background worker runs as it is in a hidden page. Not supported in the reader: text inside frames from other sites, PDFs and downloads.

## PDFs

Chrome's PDF viewer does not let extensions read a selection, so PDFs open in the extension's own reader. There the button, popup and Save work as on a web page.

- When a tab shows a PDF, the toolbar icon says `PDF`. Click it to open that PDF in the reader; Back returns to Chrome's viewer.
- Or right-click selected text in Chrome's viewer and choose `Translate selection`. The popup translates it without its sentence and has an `Open in reader` button.
- For a file on your computer, click the toolbar icon, then `Read a PDF`, and choose the file or drop it on the page. To open such files with the icon too, turn on "Allow access to file URLs" for the extension in `chrome://extensions`.

A PDF has no sentences, only pieces of text placed on a page. The reader works out lines, columns and paragraphs from their positions and joins words broken at the end of a line. This can go wrong in tables, formulas and lists of references. Scanned pages without text cannot be translated.

Saved words keep the address of the PDF. Words from a file you chose or dropped have none.

## Video Subtitles

Click a word in the English subtitles of a video: the video pauses and the popup shows the word translated in its sentence, with `Save`. Closing the popup, or clicking the video, plays it again. This also works in full screen. Turn it off on the options page.

- It works for videos that use the browser's own subtitles, and for players that draw their own: YouTube, Netflix, Vimeo, Video.js, JW Player, Shaka Player, Plyr, MediaElement.js, Vidstack, Bitmovin, ArtPlayer and DPlayer. To add a player, add the selector of its caption box to `PLAYER_CAPTIONS` in `extension/content_video.js`.
- Subtitles marked as another language are left alone.
- A sentence that runs over several subtitles is joined. YouTube, Netflix, Vimeo and some others only have the current subtitle in the page, so there the sentence ends with what has been shown so far.
- The browser's own subtitles cannot be clicked, so the extension hides them and draws them again in the same place, without italics or colors. If something on the page covers them, the browser draws them again.
- Videos inside a shadow root, as in some web components, are not found.

## Claude and Codex

On a Mac, the options page can switch from the built-in translator to Claude Code or Codex. They need a small native host, which routes the selected text to `claude -p` or `codex exec`; only the selected text is sent, or the word and its sentence for word details. Both programs must already be installed and signed in.

```bash
npm run extension:id                                  # prints the extension's ID
node native-host/install-macos.js <chrome-extension-id>
```

The native host is registered for your user as `com.alex.english_romanian_selection_translator`.

### Speed Settings

The options page sets the model and effort per provider. Smaller models and lower effort are faster; leave a field empty to use the CLI's own default.

- Claude Code defaults to `haiku` with `low` effort and a short translator system prompt instead of Claude Code's default agent prompt.
- Codex defaults to your configured Codex model with `low` reasoning effort. Newer Codex models reject `minimal` (use `none` or `low`); keep `minimal` only for older models that accept it.

Translations stream into the popup as they are generated. The extension opens a `connectNative` port, the host reads Claude's `stream-json` output (or Codex's `--json` events) and sends partial text, and closing the popup closes the port and stops the CLI. Codex usually reports only the finished message, so with Codex the text appears all at once. If streaming fails before any text arrives, the extension falls back to a one-shot request.

With Claude, the extension starts the translator as soon as the button appears, before you click it. The `claude` CLI spends about 0.6s getting ready before it can send anything, and that happens while you move to the button; the selected text is sent only when you click, and no translation request is made before that. Hiding the button stops the waiting process, and an unused one stops after 60 seconds. Codex is started on the click as before.

Successful Claude and Codex translations are cached in `chrome.storage.local` (up to 500 entries, least recently used dropped first) and reused instantly. The cache stays on this computer across browser restarts; clear it from the options page.

## Saved Words

Click `Save` in the popup to keep a word or short phrase (up to 5 words) with its translation, the sentence around it and the page it came from. If the word is already saved, the popup says so as soon as it opens, with its saved translation and next review, and the button offers to add the new sentence instead.

After a save with Claude or Codex, the extension asks the provider about the word in its sentence, in the background: base form, part of speech, the meaning in that sentence and a new example. These appear on the flashcard. Because the word's other forms are stored too, selecting "gains" tells you "gain" is already saved; add the sentence to that card, or save the word separately. Turn this off on the options page. For words without details, use the `Add details` button on the learn page.

Click the toolbar icon to review. Each card shows the word in its sentence; reveal the translation (`Space`) and rate how well you knew it (`1`–`4`). The rating decides when the word comes back, using the FSRS algorithm from [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), copied to `extension/vendor/`. The number on the icon is how many words are due. The same page lists all saved words, with search, edit and delete.

Words are kept apart by language; the review page shows those of the language you translate into now.

Words live in the extension's own IndexedDB database on this computer, separate from the translation cache, so clearing the cache does not touch them. Removing the extension deletes them: use `Export Words` on the options page for a JSON backup with your review progress, and `Import Words` to merge one back in.

## Updating

After pulling new code, click the reload icon on the extension in `chrome://extensions` before using it, then refresh open tabs. Until then Chrome can keep running the old background worker, which cannot save words to an upgraded database. Do not remove the extension: that deletes your saved words.

## Security

Web pages are not trusted, and neither is the text you select on them.

- The button and popup react only to your own clicks and keys, not to page scripts, and the page cannot read the popup. Text that you select inside the popup is the exception: the page can read it, and the rest of the popup's text too, until the popup closes or starts another translation.
- The PDF reader opens only `http`, `https` and `file` addresses, and web pages cannot open or embed it. Scripts inside PDFs do not run. It downloads the PDF with your cookies for that site, so PDFs behind a login work; this is why the extension has access to all sites in `host_permissions`.
- The words of video subtitles follow the same rule: only your own click opens the popup. The page writes the subtitles, so the extension uses them as plain text only.
- In the Android app the button, popup and saved words are in a second, transparent WebView over the page. The page's own WebView has no way to call the app. After you touch the page, the app asks it what is selected and takes the answer as plain text only, so a page can offer a wrong text but cannot press the button, read a translation or save a word. The app's own pages can load nothing from the internet but the models.
- Claude runs without tools. Codex runs with its command, image, app, plugin and web tools off, and without your `config.toml`, so your MCP servers stay out. Only `model`, `model_provider`, `openai_base_url` and `cli_auth_credentials_store` are taken from it; a custom `[model_providers]` table is not supported.
- This needs a recent Codex (checked from 0.140 to 0.180). An older one is refused with `PROVIDER_OUTDATED` instead of running unprotected.

## Languages of the Menus

The menus are in English, Romanian, Spanish, Brazilian Portuguese, Italian, French, German, Polish, Japanese, Korean and Vietnamese. They follow the browser's language, then the language you translate into; the options page has a choice.

The code holds the English texts. `extension/messages/` holds the translations, found by the English text: `popup.js` has the button and popup in all languages, because it runs on every page, and each other file the rest of one language. `extension/_locales/` has the name and description that browsers and stores show.

To add a language, add its texts to `popup.js`, `<language>.js`, `all.js`, `_locales/` and `Menus in` on the options page, and its plural forms to `extension/messages.js` if they are not one and other. The tests list every text that is missing. The Android app uses the same files, plus `android/app/src/main/res/values-*/strings.xml`.

Portuguese translations are Brazilian: `extension/engine/brazilian_words.js` replaces the European words the model mixes in, except in a browser set to European Portuguese.

## Test

```bash
npm ci
npm test
```

Smoke-test the registered native bridge:

```bash
npm run smoke:native -- codex predatory
npm run smoke:native -- explain claude gains "The gains were small."
```

Benchmark translation speed through the registered native host (run on the Mac where the host is installed):

```bash
npm run bench -- claude                       # CLI default model vs. haiku:low
npm run bench -- claude haiku:low sonnet:low  # specific model:effort pairs
npm run bench -- codex default:default default:low
RUNS=5 npm run bench -- claude                # runs per setting (default 3)
STREAM=0 npm run bench -- claude              # one-shot requests instead of streaming
WARM=1 npm run bench -- claude                # start Claude 1s ahead, as when the button appears
```

The benchmark reports time to first text and time to the finished translation.

## Notes

- The native host supports macOS user-level Chrome registration.
- The engine and its models are licensed under MPL 2.0; see `extension/engine/vendor/`.
- The PDF reader uses [PDF.js](https://github.com/mozilla/pdf.js) under Apache License 2.0; see `extension/vendor/pdfjs/`.
- No localhost HTTP server is opened.
- No API keys are stored in the extension.
