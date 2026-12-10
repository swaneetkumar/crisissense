"use client";

import { useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { useReports } from "@/components/ReportsProvider";

export function CommandHeader() {
  const {
    grouped,
    reports,
    lastRunSummary,
    clearAllReports,
    simState,
    simStats,
    simClockLabel,
  } = useReports();
  const [confirmingClear, setConfirmingClear] = useState(false);

  const handleConfirmClear = () => {
    clearAllReports();
    setConfirmingClear(false);
  };

  return (
    <header className="border-b border-line bg-gradient-to-b from-secondary to-page text-ink">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-brand-accent/60 bg-tint shadow-xs">
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M12 2.5L4.5 5.8V11.2C4.5 16.25 7.72 20.9 12 22.3C16.28 20.9 19.5 16.25 19.5 11.2V5.8L12 2.5Z"
                  fill="var(--brand-primary)"
                  stroke="var(--brand-hover)"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 8V13M12 16.2H12.01"
                  stroke="var(--text-on-brand)"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold tracking-tight text-ink sm:text-2xl">
                CrisisSense
              </h1>
              <p className="text-xs font-medium text-ink-secondary sm:text-sm">
                AI Emergency Triage Command Center
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!confirmingClear ? (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                disabled={reports.length === 0}
                className="btn-secondary text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear all reports
              </button>
            ) : (
              <div
                role="group"
                aria-label="Confirm clear all reports"
                className="flex flex-wrap items-center gap-2 rounded-control border border-crit-edge bg-crit-bg px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-crit-fg">
                  Clear all reports?
                </span>
                <button
                  type="button"
                  onClick={handleConfirmClear}
                  className="btn-danger-solid px-3 py-1 text-xs"
                >
                  Yes, clear all
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  className="btn-secondary px-3 py-1 text-xs"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
          <dl
            aria-label="Live report counters"
            className="flex flex-wrap items-center gap-2 text-xs"
          >
            <div className="inline-flex items-center gap-1.5 rounded-full border border-line-input bg-surface px-3 py-1 shadow-2xs">
              <dt className="font-medium text-ink-secondary">Total</dt>
              <dd className="font-bold text-ink">{grouped.counts.total}</dd>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-crit-edge/70 bg-crit-bg px-3 py-1">
              <dt className="font-medium text-crit-fg">Critical</dt>
              <dd className="font-bold text-crit-fg">
                {grouped.counts.critical}
              </dd>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-high-edge/70 bg-high-bg px-3 py-1">
              <dt className="font-medium text-high-fg">High</dt>
              <dd className="font-bold text-high-fg">{grouped.counts.high}</dd>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-med-edge/70 bg-med-bg px-3 py-1">
              <dt className="font-medium text-med-fg">Medium</dt>
              <dd className="font-bold text-med-fg">{grouped.counts.medium}</dd>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-low-edge/70 bg-low-bg px-3 py-1">
              <dt className="font-medium text-low-fg">Low</dt>
              <dd className="font-bold text-low-fg">{grouped.counts.low}</dd>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-high-fg/60 bg-tint px-3 py-1">
              <dt className="font-medium text-brand-hover">
                Needs verification:
              </dt>
              <dd className="font-bold text-brand-hover">
                {grouped.counts.needs_verification}
              </dd>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-merg-edge/60 bg-merg-bg px-3 py-1">
              <dt className="font-medium text-merg-fg">Merged:</dt>
              <dd className="font-bold text-merg-fg">{grouped.counts.merged}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3">
            {lastRunSummary && (
              <p
                role="status"
                aria-live="polite"
                className="text-xs font-semibold text-ink-secondary"
              >
                Gemini: {lastRunSummary.gemini}, Fallback:{" "}
                {lastRunSummary.fallback}
              </p>
            )}
            {(simState.status !== "idle" || simStats.reportsReceived > 0) && (
              <p className="text-xs font-semibold text-brand-hover">
                {simClockLabel} ·{" "}
                {simState.mode === "live" ? "Live AI" : "Replay"} (
                {simState.speed}x)
              </p>
            )}
          </div>
        </div>

        {lastRunSummary?.fallback_used && (
          <div
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 rounded-control border border-brand bg-alert-fallback px-3.5 py-2.5 text-xs font-semibold text-brand-hover sm:text-sm"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-brand"
              aria-hidden="true"
            />
            <span>
              AI service unavailable for some messages. Rule-based fallback
              used. Review these reports carefully.
            </span>
          </div>
        )}
      </div>
    </header>
  );
}
