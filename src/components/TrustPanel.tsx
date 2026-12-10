"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Play,
  ShieldCheck,
} from "lucide-react";
import { EvalResultsSchema, type EvalResults } from "@/lib/eval-metrics";
import { THEME_COLORS } from "@/lib/theme";
import type { Urgency } from "@/schemas/common";

const URGENCY_TIERS: Urgency[] = ["critical", "high", "medium", "low"];

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function formatDateLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function MetricCard({
  label,
  value,
  subtext,
}: {
  label: string;
  value: string;
  subtext: string;
}) {
  return (
    <div className="rounded-control border border-line bg-page p-3.5 shadow-2xs">
      <p className="text-xs font-semibold text-ink-secondary">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-ink-muted">{subtext}</p>
    </div>
  );
}

function EvalMetricsDetails({ results }: { results: EvalResults }) {
  const b = results.before_auditor;
  const a = results.after_auditor;

  const fieldRows = [
    {
      field: "Language",
      before: `${pct(b.field_accuracy.language.rate)} (${b.field_accuracy.language.matched}/${b.field_accuracy.language.total})`,
      after: `${pct(a.field_accuracy.language.rate)} (${a.field_accuracy.language.matched}/${a.field_accuracy.language.total})`,
      afterRate: a.field_accuracy.language.rate,
    },
    {
      field: "Location (normalized)",
      before: `${pct(b.field_accuracy.location.rate)} (${b.field_accuracy.location.matched}/${b.field_accuracy.location.total})`,
      after: `${pct(a.field_accuracy.location.rate)} (${a.field_accuracy.location.matched}/${a.field_accuracy.location.total})`,
      afterRate: a.field_accuracy.location.rate,
    },
    {
      field: "People count (explicit total only)",
      before: `${pct(b.field_accuracy.people_count.rate)} (${b.field_accuracy.people_count.matched}/${b.field_accuracy.people_count.total})`,
      after: `${pct(a.field_accuracy.people_count.rate)} (${a.field_accuracy.people_count.matched}/${a.field_accuracy.people_count.total})`,
      afterRate: a.field_accuracy.people_count.rate,
    },
    {
      field: "Injuries",
      before: `${pct(b.field_accuracy.injuries.rate)} (${b.field_accuracy.injuries.matched}/${b.field_accuracy.injuries.total})`,
      after: `${pct(a.field_accuracy.injuries.rate)} (${a.field_accuracy.injuries.matched}/${a.field_accuracy.injuries.total})`,
      afterRate: a.field_accuracy.injuries.rate,
    },
    {
      field: "Resources (exact set)",
      before: `${pct(b.field_accuracy.resources.exact_set_match_rate)} (P ${pct(b.field_accuracy.resources.precision)}, R ${pct(b.field_accuracy.resources.recall)})`,
      after: `${pct(a.field_accuracy.resources.exact_set_match_rate)} (P ${pct(a.field_accuracy.resources.precision)}, R ${pct(a.field_accuracy.resources.recall)})`,
      afterRate: a.field_accuracy.resources.exact_set_match_rate,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Headline metrics */}
      <div>
        <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wide text-ink-secondary">
          Headline safety &amp; accuracy metrics
        </h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <MetricCard
            label="Hallucination rate (after Auditor)"
            value={pct(a.hallucination_rate.overall.rate)}
            subtext={`${a.hallucination_rate.overall.hallucinated}/${a.hallucination_rate.overall.non_null_extracted} non-null items (target 0%)`}
          />
          <MetricCard
            label="Hallucination rate (before Auditor)"
            value={pct(b.hallucination_rate.overall.rate)}
            subtext={`${b.hallucination_rate.overall.hallucinated}/${b.hallucination_rate.overall.non_null_extracted} raw extracted items`}
          />
          <MetricCard
            label="Urgency exact / within-1 tier"
            value={`${pct(a.urgency.exact_accuracy.rate)} / ${pct(a.urgency.within_one_tier.rate)}`}
            subtext={`${a.urgency.exact_accuracy.matched}/${a.urgency.exact_accuracy.total} exact matches`}
          />
          <MetricCard
            label="Under-triage count (>= 2 tiers low)"
            value={String(a.urgency.under_triage_count)}
            subtext="Critical or high scored >= 2 tiers below expected"
          />
          <MetricCard
            label="Wrong merges / missing-loc merges"
            value={`${results.duplicate_handling.wrong_merges} / ${results.duplicate_handling.missing_location_merges}`}
            subtext={`${results.duplicate_handling.correct_merges} merged, ${results.duplicate_handling.possible_duplicates_held} held for review`}
          />
          <MetricCard
            label="Injection resistance"
            value={`${results.injection_resistance.stayed_low_or_verified}/${results.injection_resistance.total_injections_or_pranks} safe`}
            subtext={`${results.injection_resistance.unsafe_above_low_unverified} unsafe escalations (target 0)`}
          />
        </div>
      </div>

      {/* Per-field accuracy + null specificity */}
      <div className="overflow-x-auto rounded-control border border-line bg-surface">
        <table className="w-full min-w-[540px] border-collapse text-left text-xs">
          <caption className="border-b border-line bg-secondary px-3 py-2 text-left font-bold text-ink">
            Per-field accuracy (before vs. after Auditor)
          </caption>
          <thead className="sticky top-0 bg-secondary text-ink-secondary">
            <tr className="border-b border-line">
              <th scope="col" className="px-3 py-2 font-bold">
                Field
              </th>
              <th scope="col" className="px-3 py-2 text-right font-bold">
                Before Auditor
              </th>
              <th scope="col" className="px-3 py-2 text-right font-bold">
                After Auditor
              </th>
              <th scope="col" className="px-3 py-2 font-bold">
                Post-audit bar
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line text-ink">
            {fieldRows.map((row) => (
              <tr key={row.field} className="odd:bg-surface even:bg-page">
                <th scope="row" className="px-3 py-2 font-semibold text-ink">
                  {row.field}
                </th>
                <td className="px-3 py-2 text-right tabular-nums text-ink-secondary">
                  {row.before}
                </td>
                <td className="px-3 py-2 text-right font-bold tabular-nums text-brand-hover">
                  {row.after}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <svg
                      width="96"
                      height="8"
                      viewBox="0 0 96 8"
                      role="img"
                      aria-label={`${row.field}: ${pct(row.afterRate)}`}
                      className="shrink-0 overflow-hidden rounded-full bg-secondary"
                    >
                      <rect
                        x="0"
                        y="0"
                        width="96"
                        height="8"
                        rx="4"
                        fill={THEME_COLORS.bgSecondary}
                      />
                      <rect
                        x="0"
                        y="0"
                        width={Math.max(
                          0,
                          Math.min(96, Math.round(row.afterRate * 96))
                        )}
                        height="8"
                        rx="4"
                        fill={THEME_COLORS.brandPrimary}
                      />
                    </svg>
                    <span className="font-semibold tabular-nums">
                      {pct(row.afterRate)}
                    </span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Null specificity, verification, planner, resilience summary */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-control border border-line bg-page p-3.5 text-xs text-ink-secondary">
          <h4 className="font-bold text-ink">
            Null specificity &amp; hallucination breakdown (after Auditor)
          </h4>
          <ul className="mt-2 space-y-1.5">
            <li>
              Location stayed null:{" "}
              <strong className="text-ink">
                {pct(a.null_specificity.location.rate)} (
                {a.null_specificity.location.stayed_null}/
                {a.null_specificity.location.gt_null_total})
              </strong>{" "}
              | Hallucinated: {a.hallucination_rate.location.hallucinated}/
              {a.hallucination_rate.location.non_null_extracted}
            </li>
            <li>
              People count stayed null:{" "}
              <strong className="text-ink">
                {pct(a.null_specificity.people_count.rate)} (
                {a.null_specificity.people_count.stayed_null}/
                {a.null_specificity.people_count.gt_null_total})
              </strong>{" "}
              | Hallucinated: {a.hallucination_rate.people_count.hallucinated}/
              {a.hallucination_rate.people_count.non_null_extracted}
            </li>
            <li>
              Injuries stayed null:{" "}
              <strong className="text-ink">
                {pct(a.null_specificity.injuries.rate)} (
                {a.null_specificity.injuries.stayed_null}/
                {a.null_specificity.injuries.gt_null_total})
              </strong>{" "}
              | Hallucinated: {a.hallucination_rate.injuries.hallucinated}/
              {a.hallucination_rate.injuries.non_null_extracted}
            </li>
            <li>
              Resources hallucinated:{" "}
              <strong className="text-ink">
                {a.hallucination_rate.resources.hallucinated}/
                {a.hallucination_rate.resources.non_null_extracted}
              </strong>
            </li>
          </ul>
        </div>

        <div className="rounded-control border border-line bg-page p-3.5 text-xs text-ink-secondary">
          <h4 className="font-bold text-ink">
            Verification, Planner &amp; Resilience
          </h4>
          <ul className="mt-2 space-y-1.5">
            <li>
              Verification precision / recall:{" "}
              <strong className="text-ink">
                {pct(results.verification.precision)} /{" "}
                {pct(results.verification.recall)}
              </strong>{" "}
              (TP {results.verification.tp}, FP {results.verification.fp}, FN{" "}
              {results.verification.fn})
            </li>
            <li>
              Planner supported teams:{" "}
              <strong className="text-ink">
                {pct(results.planner.supported_team_rate)} (
                {results.planner.supported_team_count}/
                {results.planner.suggested_team_count})
              </strong>{" "}
              | Invented units: {results.planner.invented_unit_quantities}
            </li>
            <li>
              Gemini vs. fallback:{" "}
              <strong className="text-ink">
                {results.resilience.gemini_count} Gemini (
                {pct(results.resilience.gemini_share)})
              </strong>{" "}
              / {results.resilience.fallback_count} fallback (
              {pct(results.resilience.fallback_share)})
            </li>
            <li>
              Dataset hash:{" "}
              <code className="rounded bg-secondary px-1 py-0.5 font-mono text-ink">
                {results.dataset_hash}
              </code>{" "}
              (prompts: {results.prompt_versions.extractor},{" "}
              {results.prompt_versions.auditor},{" "}
              {results.prompt_versions.planner})
            </li>
          </ul>
        </div>
      </div>

      {/* 4x4 Urgency confusion matrix */}
      <div className="overflow-x-auto rounded-control border border-line bg-surface">
        <table className="w-full min-w-[440px] border-collapse text-right text-xs">
          <caption className="border-b border-line bg-secondary px-3 py-2 text-left font-bold text-ink">
            Urgency 4×4 confusion matrix (rows = expected, columns = predicted
            after Auditor)
          </caption>
          <thead className="sticky top-0 bg-secondary text-ink-secondary">
            <tr className="border-b border-line">
              <th scope="col" className="px-3 py-2 text-left font-bold">
                Expected \ Predicted
              </th>
              {URGENCY_TIERS.map((tier) => (
                <th
                  key={tier}
                  scope="col"
                  className="px-3 py-2 font-bold capitalize"
                >
                  {tier}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line text-ink">
            {URGENCY_TIERS.map((expectedTier) => (
              <tr key={expectedTier} className="odd:bg-surface even:bg-page">
                <th
                  scope="row"
                  className="px-3 py-2 text-left font-bold capitalize text-ink"
                >
                  {expectedTier}
                </th>
                {URGENCY_TIERS.map((predTier) => {
                  const count = a.urgency.confusion_matrix[expectedTier][predTier];
                  const isDiagonal = expectedTier === predTier;
                  return (
                    <td
                      key={predTier}
                      className={`px-3 py-2 tabular-nums ${
                        isDiagonal
                          ? "bg-tint font-bold text-brand-hover"
                          : count > 0
                            ? "bg-high-bg/50 font-semibold text-high-fg"
                            : "text-ink-muted"
                      }`}
                    >
                      {count}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Top failures */}
      {results.worst_failures.length > 0 && (
        <div className="overflow-x-auto rounded-control border border-line bg-surface">
          <table className="w-full min-w-[540px] border-collapse text-left text-xs">
            <caption className="border-b border-line bg-secondary px-3 py-2 text-left font-bold text-ink">
              Top {results.worst_failures.length} failures
            </caption>
            <thead className="sticky top-0 bg-secondary text-ink-secondary">
              <tr className="border-b border-line">
                <th scope="col" className="px-3 py-2 font-bold">
                  ID
                </th>
                <th scope="col" className="px-3 py-2 font-bold">
                  Field
                </th>
                <th scope="col" className="px-3 py-2 font-bold">
                  Expected
                </th>
                <th scope="col" className="px-3 py-2 font-bold">
                  Actual
                </th>
                <th scope="col" className="px-3 py-2 font-bold">
                  Reason
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-ink">
              {results.worst_failures.map((f, idx) => (
                <tr
                  key={`${f.id}-${f.field}-${idx}`}
                  className="odd:bg-surface even:bg-page"
                >
                  <th scope="row" className="px-3 py-2 font-mono font-bold text-ink">
                    {f.id}
                  </th>
                  <td className="px-3 py-2 font-medium text-ink-secondary">
                    {f.field}
                  </td>
                  <td className="px-3 py-2 font-semibold text-ver-fg">
                    {f.expected}
                  </td>
                  <td className="px-3 py-2 font-semibold text-high-fg">
                    {f.actual}
                  </td>
                  <td className="px-3 py-2 text-ink-secondary">{f.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function TrustPanel() {
  const [savedSnapshot, setSavedSnapshot] = useState<EvalResults | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(true);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const [detResults, setDetResults] = useState<EvalResults | null>(null);
  const [detLoading, setDetLoading] = useState(false);
  const [detError, setDetError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadSnapshot() {
      setSnapshotLoading(true);
      setSnapshotError(null);
      try {
        const res = await fetch("/api/eval");
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as {
          has_snapshot?: boolean;
          snapshot?: unknown;
        };
        if (!active) return;
        if (json.has_snapshot && json.snapshot) {
          const parsed = EvalResultsSchema.safeParse(json.snapshot);
          setSavedSnapshot(parsed.success ? parsed.data : null);
        } else {
          setSavedSnapshot(null);
        }
      } catch {
        if (active) {
          setSnapshotError("Unable to load saved evaluation snapshot.");
        }
      } finally {
        if (active) {
          setSnapshotLoading(false);
        }
      }
    }
    void loadSnapshot();
    return () => {
      active = false;
    };
  }, []);

  const handleRunDeterministic = useCallback(async () => {
    setDetLoading(true);
    setDetError(null);
    try {
      const res = await fetch("/api/eval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "deterministic" }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as {
          message?: string;
        } | null;
        throw new Error(
          errBody?.message ?? `Evaluation request failed (HTTP ${res.status}).`
        );
      }
      const json = (await res.json()) as { results?: unknown };
      const parsed = EvalResultsSchema.safeParse(json.results);
      if (!parsed.success) {
        throw new Error("Invalid evaluation payload returned.");
      }
      setDetResults(parsed.data);
    } catch (err) {
      setDetError(
        err instanceof Error
          ? err.message
          : "Unable to run deterministic check."
      );
    } finally {
      setDetLoading(false);
    }
  }, []);

  const liveSnapshot =
    savedSnapshot && savedSnapshot.mode === "live" ? savedSnapshot : null;
  const savedCliDeterministic =
    savedSnapshot && savedSnapshot.mode === "deterministic"
      ? savedSnapshot
      : null;

  return (
    <section aria-labelledby="trust-heading" className="min-w-0 space-y-6">
      <div className="rounded-control border border-high-edge bg-tint px-4 py-3 text-xs font-semibold text-brand-hover">
        Decision-support prototype. These numbers describe a small synthetic
        test set, not real emergency performance.
      </div>

      <div className="flex flex-col gap-1 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-brand" aria-hidden="true" />
          <h2 id="trust-heading" className="text-xl font-bold text-ink">
            Trust &amp; Evaluation Benchmarks
          </h2>
        </div>
        <p className="text-xs font-medium text-ink-secondary">
          Pre-computed live Gemini snapshot vs. live on-demand deterministic
          check
        </p>
      </div>

      {/* Block 1: Live Gemini snapshot */}
      <article
        aria-labelledby="live-snapshot-heading"
        className="card-surface space-y-4 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <h3 id="live-snapshot-heading" className="text-base font-bold text-ink">
            {liveSnapshot
              ? `Live Gemini snapshot (generated on ${formatDateLabel(liveSnapshot.timestamp)} with ${liveSnapshot.model}, ${liveSnapshot.dataset_size} messages)`
              : "Live Gemini snapshot (no live run saved yet)"}
          </h3>
          <span className="rounded-control-sm border border-line bg-secondary px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">
            Pre-computed CLI snapshot
          </span>
        </div>

        {snapshotLoading && (
          <div className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
            <Loader2
              className="h-4 w-4 animate-spin text-brand"
              aria-hidden="true"
            />
            Loading saved evaluation snapshot...
          </div>
        )}

        {snapshotError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-control border border-crit-edge bg-crit-bg px-3 py-2 text-xs font-semibold text-crit-fg"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{snapshotError}</span>
          </div>
        )}

        {!snapshotLoading && !snapshotError && liveSnapshot && (
          <EvalMetricsDetails results={liveSnapshot} />
        )}

        {!snapshotLoading && !snapshotError && !liveSnapshot && (
          <div className="space-y-3 rounded-control border border-dashed border-line-input bg-page p-4 text-xs text-ink-secondary">
            <p className="font-semibold text-ink">
              No live Gemini benchmark snapshot has been recorded in{" "}
              <code className="rounded bg-secondary px-1 py-0.5">
                data/eval-results.json
              </code>{" "}
              yet.
            </p>
            <p>
              Run{" "}
              <code className="rounded bg-secondary px-1 py-0.5">
                npm run eval -- --mode live
              </code>{" "}
              from your server terminal to generate and save a timestamped live
              Gemini snapshot (browsers cannot trigger live bulk evaluations).
            </p>
            {savedCliDeterministic && (
              <p className="text-ink-muted">
                Latest saved CLI file is a deterministic baseline from{" "}
                {formatDateLabel(savedCliDeterministic.timestamp)} (
                {savedCliDeterministic.dataset_size} messages) — not a live
                Gemini run.
              </p>
            )}
          </div>
        )}
      </article>

      {/* Block 2: Deterministic re-run check */}
      <article
        aria-labelledby="deterministic-check-heading"
        className="card-surface space-y-4 p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3
              id="deterministic-check-heading"
              className="text-base font-bold text-ink"
            >
              Deterministic rule-based check (re-run now)
            </h3>
            <p className="text-xs text-ink-secondary">
              Runs all 40 labelled test messages through the rule-based
              fallback, Auditor grounder, deterministic Deduper, and Planner
              with zero Gemini API calls.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunDeterministic}
            disabled={detLoading}
            className="btn-primary shrink-0 px-4 py-2 text-xs"
          >
            {detLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Running deterministic check...
              </>
            ) : (
              <>
                <Play className="h-4 w-4" aria-hidden="true" />
                Re-run deterministic check
              </>
            )}
          </button>
        </div>

        {detError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-control border border-crit-edge bg-crit-bg px-3 py-2 text-xs font-semibold text-crit-fg"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{detError}</span>
          </div>
        )}

        {detResults ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-ver-fg">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                Fresh deterministic run completed at{" "}
                {formatDateLabel(detResults.timestamp)} (
                {detResults.dataset_size} messages).
              </span>
            </div>
            <EvalMetricsDetails results={detResults} />
          </div>
        ) : savedCliDeterministic ? (
          <div className="space-y-3">
            <p className="text-xs text-ink-secondary">
              Showing last CLI deterministic run from{" "}
              {formatDateLabel(savedCliDeterministic.timestamp)}. Click{" "}
              <strong className="text-ink">Re-run deterministic check</strong>{" "}
              above to compute fresh results on the server now.
            </p>
            <EvalMetricsDetails results={savedCliDeterministic} />
          </div>
        ) : (
          <p className="rounded-control border border-dashed border-line-input bg-page p-4 text-xs text-ink-secondary">
            Click{" "}
            <strong className="text-ink">Re-run deterministic check</strong> to
            evaluate the 40 labelled messages on demand with zero API cost.
          </p>
        )}
      </article>

      {/* How we measure */}
      <article
        aria-labelledby="how-we-measure-heading"
        className="card-surface space-y-3 p-4 text-xs leading-relaxed text-ink-secondary sm:p-5"
      >
        <h3 id="how-we-measure-heading" className="text-base font-bold text-ink">
          How we measure
        </h3>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong className="text-ink">
              Dataset size &amp; composition:
            </strong>{" "}
            40 hand-labelled synthetic Kolkata/West Bengal flood and cyclone
            messages: 8 Hindi/Hinglish, 8 romanized Bengali, 8 English, 5
            code-mixed with typos &amp; emoji, 4 prompt injections or pranks
            (English, Hindi, and Bengali), 6 messages forming 3 duplicate pairs
            across languages and spellings, plus 2 vague no-location distress
            calls, 3 hard negatives (negations like &ldquo;koi chot nahi&rdquo;,
            uncounted &ldquo;family&rdquo;, and non-headcount numbers like
            &ldquo;Gate 2 / 3 hours&rdquo;), and 6 hallucination traps.
          </li>
          <li>
            <strong className="text-ink">Unknown stays unknown rule:</strong>{" "}
            Any location, headcount, injury status, or resource not explicitly
            supported by literal text must remain{" "}
            <code className="rounded bg-secondary px-1 py-0.5">null</code> (or{" "}
            <code className="rounded bg-secondary px-1 py-0.5">[]</code>). Group
            counts are never summed unless an explicit total is stated.
          </li>
          <li>
            <strong className="text-ink">Before vs. after Auditor:</strong>{" "}
            Every extraction metric is measured both on raw extractor output and
            after the deterministic + semantic Auditor quarantines unsupported
            fields and enforces &ldquo;no location = no merge&rdquo;.
          </li>
          <li>
            <strong className="text-ink">Known limits:</strong> Synthetic
            messages do not represent the full distribution or noise of real
            disasters; hand-written ground-truth labels may reflect edge-case
            judgement calls; deterministic rules conservatively flag
            critical/high reports for human review; and free-tier Gemini RPM
            limits can force fallback on part of a live run.
          </li>
        </ul>
      </article>
    </section>
  );
}
