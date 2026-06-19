# English to Romanian Selection Translator

Chrome MV3 extension plus a macOS Native Messaging host. The extension sends only the selected browser text to the native host, and the host routes translation to either `codex exec` or `claude -p`.

## Test

```bash
npm test
```

Smoke-test the registered native bridge:

```bash
npm run smoke:native -- codex predatory
```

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

## Notes

- v1 supports macOS user-level Chrome registration.
- `codex` and `claude` must already be installed and authenticated locally.
- No localhost HTTP server is opened.
- No API keys are stored in the extension.
