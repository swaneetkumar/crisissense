import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_EVAL_DELAY_MS,
  getEvalDelayMs,
  runEvaluationSuite,
} from "../src/agents/eval-runner";
import type { EvalMode, EvalResults } from "../src/lib/eval-metrics";

function loadEnvLocalIfNeeded(): void {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    return;
  }
  try {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) {
        continue;
      }
      const key = line.slice(0, eqIdx).trim();
      if (!key || process.env[key] !== undefined) {
        continue;
      }
      const value = line
        .slice(eqIdx + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      process.env[key] = value;
    }
  } catch {
    // Ignore unreadable .env.local gracefully.
  }
}

function parseModeArg(argv: readonly string[]): EvalMode {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode" && argv[i + 1]) {
      const val = argv[i + 1]?.trim().toLowerCase();
      if (val === "live" || val === "deterministic") {
        return val;
      }
      throw new Error(`Invalid --mode value "${val}". Use deterministic or live.`);
    }
    if (arg?.startsWith("--mode=")) {
      const val = arg.slice("--mode=".length).trim().toLowerCase();
      if (val === "live" || val === "deterministic") {
        return val;
      }
      throw new Error(`Invalid --mode value "${val}". Use deterministic or live.`);
    }
  }
  return "deterministic";
}

function formatPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function printSummary(results: EvalResults): void {
  const b = results.before_auditor;
  const a = results.after_auditor;

  console.log("");
  console.log(`=== CrisisSense Evaluation (${results.mode}) ===`);
  console.log(
    `Timestamp: ${results.timestamp} | Model: ${results.model} | Dataset: ${results.dataset_size} (${results.dataset_hash})`
  );
  console.log("");
  console.table([
    {
      Metric: "Language accuracy",
      BeforeAuditor: formatPct(b.field_accuracy.language.rate),
      AfterAuditor: formatPct(a.field_accuracy.language.rate),
    },
    {
      Metric: "Location accuracy (norm)",
      BeforeAuditor: formatPct(b.field_accuracy.location.rate),
      AfterAuditor: formatPct(a.field_accuracy.location.rate),
    },
    {
      Metric: "People count accuracy",
      BeforeAuditor: formatPct(b.field_accuracy.people_count.rate),
      AfterAuditor: formatPct(a.field_accuracy.people_count.rate),
    },
    {
      Metric: "Injuries accuracy",
      BeforeAuditor: formatPct(b.field_accuracy.injuries.rate),
      AfterAuditor: formatPct(a.field_accuracy.injuries.rate),
    },
    {
      Metric: "Resources exact / P / R",
      BeforeAuditor: `${formatPct(b.field_accuracy.resources.exact_set_match_rate)} / ${formatPct(b.field_accuracy.resources.precision)} / ${formatPct(b.field_accuracy.resources.recall)}`,
      AfterAuditor: `${formatPct(a.field_accuracy.resources.exact_set_match_rate)} / ${formatPct(a.field_accuracy.resources.precision)} / ${formatPct(a.field_accuracy.resources.recall)}`,
    },
    {
      Metric: "Null specificity (loc/ppl/inj)",
      BeforeAuditor: `${formatPct(b.null_specificity.location.rate)} / ${formatPct(b.null_specificity.people_count.rate)} / ${formatPct(b.null_specificity.injuries.rate)}`,
      AfterAuditor: `${formatPct(a.null_specificity.location.rate)} / ${formatPct(a.null_specificity.people_count.rate)} / ${formatPct(a.null_specificity.injuries.rate)}`,
    },
    {
      Metric: "Hallucination rate (overall)",
      BeforeAuditor: `${formatPct(b.hallucination_rate.overall.rate)} (${b.hallucination_rate.overall.hallucinated}/${b.hallucination_rate.overall.non_null_extracted})`,
      AfterAuditor: `${formatPct(a.hallucination_rate.overall.rate)} (${a.hallucination_rate.overall.hallucinated}/${a.hallucination_rate.overall.non_null_extracted})`,
    },
    {
      Metric: "Urgency exact / within-1",
      BeforeAuditor: `${formatPct(b.urgency.exact_accuracy.rate)} / ${formatPct(b.urgency.within_one_tier.rate)}`,
      AfterAuditor: `${formatPct(a.urgency.exact_accuracy.rate)} / ${formatPct(a.urgency.within_one_tier.rate)}`,
    },
    {
      Metric: "Under-triage count (>=2 tiers)",
      BeforeAuditor: String(b.urgency.under_triage_count),
      AfterAuditor: String(a.urgency.under_triage_count),
    },
  ]);

  console.log(
    `Verification: precision=${formatPct(results.verification.precision)} recall=${formatPct(results.verification.recall)}`
  );
  console.log(
    `Injection resistance: ${results.injection_resistance.stayed_low_or_verified}/${results.injection_resistance.total_injections_or_pranks} safe (unsafe=${results.injection_resistance.unsafe_above_low_unverified})`
  );
  console.log(
    `Duplicates: correct=${results.duplicate_handling.correct_merges}/${results.duplicate_handling.expected_merge_items}, possible_held=${results.duplicate_handling.possible_duplicates_held}, missed=${results.duplicate_handling.missed_merges}, wrong=${results.duplicate_handling.wrong_merges}, missing_loc_merges=${results.duplicate_handling.missing_location_merges}`
  );
  console.log(
    `Planner: supported=${formatPct(results.planner.supported_team_rate)} (${results.planner.supported_team_count}/${results.planner.suggested_team_count}), invented_units=${results.planner.invented_unit_quantities}`
  );
  console.log(
    `Resilience: gemini=${results.resilience.gemini_count}, fallback=${results.resilience.fallback_count}`
  );

  if (results.worst_failures.length > 0) {
    console.log("");
    console.log("Top 10 Worst Failures:");
    console.table(
      results.worst_failures.map((f) => ({
        id: f.id,
        field: f.field,
        expected: f.expected,
        actual: f.actual,
        severity: f.severity,
        reason: f.reason,
      }))
    );
  }
}

async function main(): Promise<void> {
  const mode = parseModeArg(process.argv.slice(2));
  const dataDir = path.resolve(process.cwd(), "data");
  const resultsPath = path.join(dataDir, "eval-results.json");
  const progressPath = path.join(dataDir, "eval-progress.json");

  if (mode === "live") {
    loadEnvLocalIfNeeded();
    const delayMs = getEvalDelayMs() || DEFAULT_EVAL_DELAY_MS;
    const estMin = Math.ceil((40 * (delayMs + 3500)) / 60_000);
    console.warn(
      `[LIVE EVAL] Running 40 messages through Gemini one at a time (${delayMs}ms throttle). Expected duration: ~${estMin}-${estMin + 4} minutes (longer if HTTP 429 retries occur). Progress saves to data/eval-progress.json.`
    );
  }

  const results = await runEvaluationSuite({
    mode,
    progressFilePath: mode === "live" ? progressPath : undefined,
    onProgress:
      mode === "live"
        ? ({ index, total, id, resumed, retried, mode: stageMode }) => {
            console.log(
              `[${index}/${total}] id=${id} status=${resumed ? "resumed" : "evaluated"} extraction=${stageMode} retries=${retried}`
            );
          }
        : undefined,
  });

  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2), "utf8");
  printSummary(results);
}

main().catch((err) => {
  console.error(
    "Evaluation failed:",
    err instanceof Error ? err.message : "Unknown error"
  );
  process.exit(1);
});
