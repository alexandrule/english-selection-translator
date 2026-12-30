import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Which model answers and how Codex signs in. Everything else in config.toml
// stays out, above all MCP servers, which would give web page text more tools.
const KEPT_KEYS = ["model", "model_provider", "openai_base_url", "cli_auth_credentials_store"];

// Reads the kept settings from the text of a config.toml, as `-c` values.
export function pickCodexConfig(toml) {
  const picked = {};
  for (const line of String(toml || "").split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      // Tables follow the top-level settings.
      break;
    }
    const match = line.match(/^\s*([a-z_]+)\s*=\s*("[^"\\]*"|'[^']*')\s*(?:#.*)?$/);
    if (match && KEPT_KEYS.includes(match[1])) {
      picked[match[1]] = JSON.stringify(match[2].slice(1, -1));
    }
  }
  return picked;
}

export function readCodexConfig(env = process.env) {
  const home = env.CODEX_HOME || path.join(os.homedir(), ".codex");
  try {
    return pickCodexConfig(readFileSync(path.join(home, "config.toml"), "utf8"));
  } catch {
    // No config file: Codex uses its defaults.
    return {};
  }
}
