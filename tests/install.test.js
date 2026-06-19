import assert from "node:assert/strict";
import test from "node:test";

import {
  HOST_NAME,
  buildLauncherScript,
  buildNativeHostManifest
} from "../native-host/install-macos.js";

test("native host manifest points Chrome at the launcher executable", () => {
  assert.deepEqual(
    buildNativeHostManifest({
      extensionId: "abcdefghijklmnopabcdefghijklmnop",
      launcherPath: "/Users/alex/Library/Application Support/Google/Chrome/NativeMessagingHosts/translator.sh"
    }),
    {
      name: HOST_NAME,
      description: "English to Romanian Selection Translator native host",
      path: "/Users/alex/Library/Application Support/Google/Chrome/NativeMessagingHosts/translator.sh",
      type: "stdio",
      allowed_origins: ["chrome-extension://abcdefghijklmnopabcdefghijklmnop/"]
    }
  );
});

test("launcher script uses absolute Node and host paths", () => {
  assert.equal(
    buildLauncherScript({
      nodePath: "/Users/alex/.nvm/versions/node/v24.2.0/bin/node",
      hostPath: "/Users/alex/projects/english-romanian-selection-translator/native-host/host.js",
      codexPath: "/Users/alex/.local/bin/codex",
      claudePath: "/Users/alex/.local/bin/claude",
      pathPrefix: "/Users/alex/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
    }),
    [
      "#!/bin/sh",
      "export PATH='/Users/alex/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin':${PATH:-}",
      "export SELECTION_TRANSLATOR_CODEX='/Users/alex/.local/bin/codex'",
      "export SELECTION_TRANSLATOR_CLAUDE='/Users/alex/.local/bin/claude'",
      "exec '/Users/alex/.nvm/versions/node/v24.2.0/bin/node' '/Users/alex/projects/english-romanian-selection-translator/native-host/host.js'",
      ""
    ].join("\n")
  );
});
