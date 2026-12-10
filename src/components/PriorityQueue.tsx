"use client";

import { useId, useState } from "react";
import { AlertCircle, ChevronDown, ChevronUp, RotateCw } from "lucide-react";
import { IncidentCard } from "@/components/IncidentCard";
import { useReports } from "@/components/ReportsProvider";
import type { QueueFilter } from "@/lib/store";
import type { Urgency } from "@/schemas/common";

const URGENCY_SECTIONS: Array<{
  urgency: Urgency;
  heading: string;
  badgeClass: string;
}> = [
  {
    urgency: "critical",
    heading: "Critical",
    badgeClass: "border-crit-edge bg-crit-bg text-crit-fg",
  },
  {
    urgency: "high",
    heading: "High",
    badgeClass: "border-high-edge bg-high-bg text-high-fg",
  },
  {
    urgency: "medium",
    heading: "Medium",
    badgeClass: "border-med-edge bg-med-bg text-med-fg",
  },
  {
    urgency: "low",
    heading: "Low",
    badgeClass: "border-low-edge bg-low-bg text-low-fg",
  },
];

export function PriorityQueue() {
  const {
    reports,
    grouped,
    filter,
    setFilter,
    statusAnnouncement,
    retryingId,
    isSubmitting,
    retryFailedReport,
  } = useReports();

  const [rejectedExpandedInAll, setRejectedExpandedInAll] = useState(false);
  const rejectedRegionId = useId();

  const filterTabs: Array<{ id: QueueFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: grouped.counts.allActive },
    {
      id: "needs_verification",
      label: "Needs verification",
      count: grouped.counts.needs_verification,
    },
    { id: "verified", label: "Verified", count: grouped.counts.verified },
    { id: "rejected", label: "Rejected", count: grouped.counts.rejected },
  ];

  return (
    <section aria-labelledby="queue-heading" className="space-y-4">
      <div className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </div>

      <div className="flex flex-col gap-1 border-b border-line pb-2 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 id="queue-heading" className="text-lg font-bold text-ink">
          Priority Queue
        </h2>
        <p className="text-xs font-medium text-ink-muted">
          Urgency from prioritization with grounding checks
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Filter queue by verification status"
        className="flex flex-wrap gap-2"
      >
        {filterTabs.map((tab) => {
          const selected = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setFilter(tab.id)}
              className={`focus-ring inline-flex min-h-[44px] items-center gap-2 rounded-control border px-3 py-1.5 text-xs font-semibold ${
                selected
                  ? "border-brand bg-brand text-on-brand shadow-xs"
                  : "border-line-input bg-surface text-ink hover:bg-tint hover:text-brand-hover"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  selected
                    ? "bg-brand-hover text-on-brand"
                    : "border border-line bg-secondary text-ink"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {reports.length === 0 && (
        <div className="card-surface flex flex-col items-center gap-3 border-dashed border-line-input bg-surface/80 p-6 text-center">
          <svg
            viewBox="0 0 64 48"
            className="h-12 w-16"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="6"
              y="8"
              width="52"
              height="34"
              rx="8"
              fill="var(--bg-secondary)"
              stroke="var(--border-subtle)"
              strokeWidth="2"
            />
            <rect
              x="14"
              y="15"
              width="24"
              height="4"
              rx="2"
              fill="var(--brand-accent)"
            />
            <rect
              x="14"
              y="23"
              width="36"
              height="3"
              rx="1.5"
              fill="var(--border-input)"
            />
            <rect
              x="14"
              y="30"
              width="28"
              height="3"
              rx="1.5"
              fill="var(--border-subtle)"
            />
            <circle cx="50" cy="14" r="7" fill="var(--bg-tint-orange)" stroke="var(--brand-accent)" strokeWidth="2" />
          </svg>
          <p className="text-sm font-semibold text-ink">
            Paste messages or load samples to begin triaging reports.
          </p>
          <p className="max-w-md text-xs text-ink-secondary">
            Extracted reports will appear below grouped by Critical, High,
            Medium, and Low urgency.
          </p>
        </div>
      )}

      {filter === "rejected" ? (
        <section
          aria-labelledby="queue-section-rejected-tab"
          className="section-band p-3.5 sm:p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3
                id="queue-section-rejected-tab"
                className="text-sm font-bold text-ink"
              >
                Rejected
              </h3>
              <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full border border-rej-edge bg-rej-bg px-2 py-0.5 text-xs font-bold text-rej-fg">
                {grouped.rejected.length}
              </span>
            </div>
            {grouped.rejected.length === 0 && (
              <span className="text-xs font-medium text-ink-muted">
                No rejected reports
              </span>
            )}
          </div>

          {grouped.rejected.length > 0 && (
            <div className="mt-3 space-y-3">
              {grouped.rejected.map((report) => (
                <IncidentCard key={report.id} report={report} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-4">
          {URGENCY_SECTIONS.map(({ urgency, heading, badgeClass }) => {
            const items = grouped.byUrgency[urgency];
            const sectionHeadingId = `queue-section-${urgency}`;

            return (
              <section
                key={urgency}
                aria-labelledby={sectionHeadingId}
                className="section-band p-3.5 sm:p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3
                      id={sectionHeadingId}
                      className="text-sm font-bold text-ink"
                    >
                      {heading}
                    </h3>
                    <span
                      className={`inline-flex min-w-[1.5rem] items-center justify-center rounded-full border px-2 py-0.5 text-xs font-bold ${badgeClass}`}
                    >
                      {items.length}
                    </span>
                  </div>

                  {items.length === 0 && (
                    <span className="text-xs font-medium text-ink-muted">
                      No reports
                    </span>
                  )}
                </div>

                {items.length > 0 && (
                  <div className="mt-3 space-y-3">
                    {items.map((report) => (
                      <IncidentCard key={report.id} report={report} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}

          {grouped.failed.length > 0 && (
            <section
              aria-labelledby="queue-section-failed"
              className="rounded-card border border-crit-edge bg-crit-bg/60 p-3.5 sm:p-4"
            >
              <div className="mb-3 flex items-center gap-2">
                <AlertCircle
                  className="h-4 w-4 text-crit-fg"
                  aria-hidden="true"
                />
                <h3
                  id="queue-section-failed"
                  className="text-sm font-bold text-crit-fg"
                >
                  Could not process
                </h3>
                <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full border border-crit-edge bg-surface px-2 py-0.5 text-xs font-bold text-crit-fg">
                  {grouped.failed.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {grouped.failed.map((item) => {
                  const isThisRetrying = retryingId === item.id;
                  const canRetry =
                    item.maskedText.trim().length > 0 &&
                    retryingId === null &&
                    !isSubmitting;

                  return (
                    <article
                      key={item.id}
                      className="card-surface flex flex-col gap-2.5 border-crit-edge/70 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="break-words text-xs font-semibold text-ink sm:text-sm">
                          {item.maskedText || "[Empty after sanitization]"}
                        </p>
                        <p className="text-xs font-medium text-crit-fg">
                          {item.errorCode ?? item.error ?? "EXTRACTION_FAILED"}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={!canRetry}
                        onClick={() => retryFailedReport(item.id)}
                        className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
                      >
                        <RotateCw
                          className={`h-3.5 w-3.5 ${
                            isThisRetrying ? "animate-spin" : ""
                          }`}
                          aria-hidden="true"
                        />
                        {isThisRetrying ? "Retrying..." : "Retry"}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {filter === "all" && grouped.rejected.length > 0 && (
            <section
              aria-labelledby="queue-section-rejected-collapsed"
              className="section-band p-3.5 sm:p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3
                    id="queue-section-rejected-collapsed"
                    className="text-sm font-bold text-ink"
                  >
                    Rejected
                  </h3>
                  <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full border border-rej-edge bg-rej-bg px-2 py-0.5 text-xs font-bold text-rej-fg">
                    {grouped.rejected.length}
                  </span>
                </div>
                <button
                  type="button"
                  aria-expanded={rejectedExpandedInAll}
                  aria-controls={rejectedRegionId}
                  onClick={() => setRejectedExpandedInAll((prev) => !prev)}
                  className="btn-secondary px-3 py-1.5 text-xs"
                >
                  {rejectedExpandedInAll ? "Hide rejected" : "Show rejected"}
                  {rejectedExpandedInAll ? (
                    <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                  )}
                </button>
              </div>

              {rejectedExpandedInAll && (
                <div id={rejectedRegionId} className="mt-3 space-y-3">
                  {grouped.rejected.map((report) => (
                    <IncidentCard key={report.id} report={report} />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
