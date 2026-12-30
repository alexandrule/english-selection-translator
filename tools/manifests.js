// extension/manifest.json is Chrome's, so that the folder loads as it is.
export function createManifest(source, browser) {
  if (browser === "chrome") {
    return source;
  }
  if (browser === "chrome-store") {
    // The store gives the extension its own key. People there have no native
    // host, so Claude and Codex are left out, with the permission for them.
    const { key, permissions, ...manifest } = source;
    return { ...manifest, permissions: permissions.filter((permission) => permission !== "nativeMessaging") };
  }
  const { key, minimum_chrome_version, background, permissions, ...manifest } = source;
  return {
    ...manifest,
    permissions: permissions.filter((permission) => !UNUSED_PERMISSIONS[browser].includes(permission)),
    // These browsers have a background page, which runs the engine itself.
    background: { scripts: [background.service_worker], type: background.type },
    ...BROWSERS[browser]
  };
}

const UNUSED_PERMISSIONS = {
  firefox: ["offscreen"],
  // Claude and Codex need a program on the computer that Safari cannot start.
  safari: ["offscreen", "nativeMessaging"]
};

const BROWSERS = {
  firefox: {
    browser_specific_settings: {
      gecko: {
        id: "selection-translator@alexandrule",
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["none"] }
      },
      gecko_android: { strict_min_version: "142.0" }
    }
  },
  safari: {
    // Older versions ignore 'wasm-unsafe-eval' and so refuse to run the engine.
    browser_specific_settings: { safari: { strict_min_version: "26.0" } }
  }
};
