#!/usr/bin/env node
// Times real translations through the registered native host.
//
//   npm run bench -- claude                      # CLI default vs. the fast default
//   npm run bench -- claude haiku:low sonnet:low # specific model:effort pairs
//   npm run bench -- codex :minimal :low         # empty model = CLI default model
//   RUNS=5 npm run bench -- claude               # runs per setting (default 3)
//
// "default" (or an empty value) means no flag is passed, so the CLI's own default is used.
import { sendToNativeHost } from "./native-client.js";

const DEFAULT_CONFIGS = {
  claude: ["default:default", "haiku:low"],
  codex: ["default:default", "default:minimal"]
};
const SAMPLE_TEXT =
  "The committee postponed its decision until next week, citing incomplete data from two regional offices.";

const provider = process.argv[2] || "claude";
if (!DEFAULT_CONFIGS[provider]) {
  process.stderr.write(`Unknown provider "${provider}". Use claude or codex.\n`);
  process.exit(1);
}
const configs = process.argv.length > 3 ? process.argv.slice(3) : DEFAULT_CONFIGS[provider];
const runs = Math.max(1, Number.parseInt(process.env.RUNS || "3", 10) || 3);
const text = process.env.TEXT || SAMPLE_TEXT;

function parseConfig(config) {
  const [model = "", effort = ""] = config.split(":");
  const clean = (value) => (value === "default" ? "" : value.trim());
  return { model: clean(model), effort: clean(effort) };
}

function label({ model, effort }) {
  return `model=${model || "default"} effort=${effort || "default"}`;
}

const summary = [];
for (const config of configs) {
  const options = parseConfig(config);
  const times = [];
  let lastTranslation = "";
  let failure = "";

  process.stdout.write(`\n${provider} ${label(options)}\n`);
  for (let run = 1; run <= runs; run += 1) {
    try {
      const { elapsedMs, response } = await sendToNativeHost({
        id: `bench-${Date.now()}`,
        action: "translate",
        provider,
        text,
        sourceLang: "en",
        targetLang: "ro",
        ...(options.model ? { model: options.model } : {}),
        ...(options.effort ? { effort: options.effort } : {})
      });
      if (!response.ok) {
        failure = `${response.errorCode}: ${response.message}`;
        process.stdout.write(`  run ${run}: failed (${failure})\n`);
        break;
      }
      times.push(elapsedMs);
      lastTranslation = response.translation;
      process.stdout.write(`  run ${run}: ${elapsedMs} ms\n`);
    } catch (error) {
      failure = error.message;
      process.stdout.write(`  run ${run}: failed (${failure})\n`);
      break;
    }
  }

  if (lastTranslation) {
    process.stdout.write(`  output: ${lastTranslation}\n`);
  }
  const sorted = [...times].sort((a, b) => a - b);
  summary.push({
    setting: label(options),
    medianMs: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
    minMs: sorted[0] ?? null,
    failure: failure || undefined
  });
}

process.stdout.write("\nSummary\n");
console.table(summary);
