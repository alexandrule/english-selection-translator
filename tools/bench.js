#!/usr/bin/env node
// Times real translations through the registered native host.
//
//   npm run bench -- claude                      # CLI default vs. the fast default
//   npm run bench -- claude haiku:low sonnet:low # specific model:effort pairs
//   npm run bench -- codex :minimal :low         # empty model = CLI default model
//   RUNS=5 npm run bench -- claude               # runs per setting (default 3)
//   STREAM=0 npm run bench -- claude             # one-shot (non-streaming) requests
//   WARM=1 npm run bench -- claude               # prepare first, as when the RO button appears
//   HOST_LAUNCHER=/path/to/launcher.sh ...       # another host than the registered one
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
const stream = process.env.STREAM !== "0";
const warm = process.env.WARM === "1";
const launcherPath = process.env.HOST_LAUNCHER || undefined;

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
  const firstTextTimes = [];
  let lastTranslation = "";
  let failure = "";

  process.stdout.write(`\n${provider} ${label(options)}\n`);
  for (let run = 1; run <= runs; run += 1) {
    try {
      const modelOptions = {
        ...(options.model ? { model: options.model } : {}),
        ...(options.effort ? { effort: options.effort } : {})
      };
      const prepare = warm
        ? { id: `prepare-${Date.now()}`, action: "prepare", provider, ...modelOptions }
        : null;
      const { elapsedMs, firstPartialMs, response } = await sendToNativeHost({
        id: `bench-${Date.now()}`,
        action: "translate",
        provider,
        text,
        sourceLang: "en",
        targetLang: "ro",
        stream,
        ...modelOptions
      }, { prepare, ...(launcherPath ? { launcherPath } : {}) });
      if (!response.ok) {
        failure = `${response.errorCode}: ${response.message}`;
        process.stdout.write(`  run ${run}: failed (${failure})\n`);
        break;
      }
      times.push(elapsedMs);
      if (firstPartialMs !== null) {
        firstTextTimes.push(firstPartialMs);
      }
      lastTranslation = response.translation;
      const firstText = firstPartialMs === null ? "" : `first text ${firstPartialMs} ms, `;
      process.stdout.write(`  run ${run}: ${firstText}done ${elapsedMs} ms\n`);
    } catch (error) {
      failure = error.message;
      process.stdout.write(`  run ${run}: failed (${failure})\n`);
      break;
    }
  }

  if (lastTranslation) {
    process.stdout.write(`  output: ${lastTranslation}\n`);
  }
  summary.push({
    setting: label(options),
    firstTextMedianMs: median(firstTextTimes),
    doneMedianMs: median(times),
    doneMinMs: times.length ? Math.min(...times) : null,
    failure: failure || undefined
  });
}

process.stdout.write("\nSummary\n");
console.table(summary);

function median(values) {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}
