# English to Romanian Selection Translator

Chrome MV3 extension plus a macOS Native Messaging host. The extension sends only the selected browser text to the native host, and the host routes translation to either `codex exec` or `claude -p`.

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
WARM=1 npm run bench -- claude                # start Claude 1s ahead, as when the RO button appears
```

The benchmark reports time to first text and time to the finished translation.

## Speed Settings

The options page sets the model and effort per provider. Smaller models and lower effort are faster; leave a field empty to use the CLI's own default.

- Claude Code defaults to `haiku` with `low` effort and a short translator system prompt instead of Claude Code's default agent prompt.
- Codex defaults to your configured Codex model with `low` reasoning effort. Newer Codex models reject `minimal` (use `none` or `low`); keep `minimal` only for older models that accept it.

Translations stream into the popup as they are generated. The extension opens a `connectNative` port, the host reads Claude's `stream-json` output (or Codex's `--json` events) and sends partial text, and closing the popup closes the port and stops the CLI. Codex usually reports only the finished message, so with Codex the text appears all at once. If streaming fails before any text arrives, the extension falls back to a one-shot request.

With Claude, the extension starts the translator as soon as the `RO` button appears, before you click it. The `claude` CLI spends about 0.6s getting ready before it can send anything, and that happens while you move to the button; the selected text is sent only when you click, and no translation request is made before that. Hiding the button stops the waiting process, and an unused one stops after 60 seconds. Codex is started on the click as before.

Successful translations are cached in `chrome.storage.local` (up to 500 entries, least recently used dropped first) and reused instantly. The cache stays on this computer across browser restarts; clear it from the options page.

## Saved Words

Click `Save` in the popup to keep a word or short phrase (up to 5 words) with its translation, the sentence around it and the page it came from. If the word is already saved, the popup says so as soon as it opens, with its saved translation and next review, and the button offers to add the new sentence instead.

After a save, the extension asks the provider about the word in its sentence, in the background: base form, part of speech, the meaning in that sentence and a new example. These appear on the flashcard. Because the word's other forms are stored too, selecting "gains" tells you "gain" is already saved; add the sentence to that card, or save the word separately. Turn this off on the options page. For words without details, use the `Add details` button on the learn page.

Click the toolbar icon to review. Each card shows the word in its sentence; reveal the translation (`Space`) and rate how well you knew it (`1`–`4`). The rating decides when the word comes back, using the FSRS algorithm from [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), copied to `extension/vendor/`. The number on the icon is how many words are due. The same page lists all saved words, with search, edit and delete.

Words live in the extension's own IndexedDB database on this computer, separate from the translation cache, so clearing the cache does not touch them. Removing the extension deletes them: use `Export Words` on the options page for a JSON backup with your review progress, and `Import Words` to merge one back in.

## Local Install

Create a stable unpacked-extension ID:

```bash
npm run extension:id
```

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Load unpacked extension from `extension/`.
4. Confirm Chrome shows the extension ID printed by `npm run extension:id`.
5. Register the native host:

```bash
node native-host/install-macos.js <chrome-extension-id>
```

The registered native host name is `com.alex.english_romanian_selection_translator`.

After registration, select English text on a web page and click the `RO` button that appears near the selection. Change the local provider from the extension options page.

## Updating

After pulling new code, click the reload icon on the extension in `chrome://extensions` before using it, then refresh open tabs. Until then Chrome can keep running the old background worker, which cannot save words to an upgraded database. Do not remove the extension: that deletes your saved words.

## Security

Web pages are not trusted, and neither is the text you select on them.

- The button and popup react only to your own clicks and keys, not to page scripts, and the page cannot read the popup. Text that you select inside the popup is the exception: the page can read it, and the rest of the popup's text too, until the popup closes or starts another translation.
- Claude runs without tools. Codex runs with its command, image, app, plugin and web tools off, and without your `config.toml`, so your MCP servers stay out. Only `model`, `model_provider`, `openai_base_url` and `cli_auth_credentials_store` are taken from it; a custom `[model_providers]` table is not supported.
- This needs a recent Codex (checked from 0.140 to 0.180). An older one is refused with `PROVIDER_OUTDATED` instead of running unprotected.

## Notes

- v1 supports macOS user-level Chrome registration.
- `codex` and `claude` must already be installed and authenticated locally.
- No localhost HTTP server is opened.
- No API keys are stored in the extension.
