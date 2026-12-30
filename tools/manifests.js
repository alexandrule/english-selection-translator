// extension/manifest.json is Chrome's, so that the folder loads as it is.
export function createManifest(source, browser) {
  if (browser !== "firefox") {
    return source;
  }
  const { key, minimum_chrome_version, background, permissions, ...manifest } = source;
  return {
    ...manifest,
    permissions: permissions.filter((permission) => permission !== "offscreen"),
    background: { scripts: [background.service_worker], type: background.type },
    browser_specific_settings: {
      gecko: {
        id: "selection-translator@alexandrule",
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["none"] }
      },
      gecko_android: { strict_min_version: "142.0" }
    }
  };
}
