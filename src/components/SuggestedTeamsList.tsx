"use client";

import { AlertTriangle, CheckSquare, Info, ShieldAlert } from "lucide-react";
import { useReports } from "@/components/ReportsProvider";
import { formatFallbackReasonPlain, getEffectiveFields } from "@/lib/store";
import type { Urgency } from "@/schemas/common";

const URGENCY_BADGE: Record<Urgency, { label: string; badgeClass: string }> = {
  critical: {
    label: "Critical",
    badgeClass: "border-crit-edge bg-crit-bg text-crit-fg",
  },
  high: {
    label: "High",
    badgeClass: "border-high-edge bg-high-bg text-high-fg",
  },
  medium: {
    label: "Medium",
    badgeClass: "border-med-edge bg-med-bg text-med-fg",
  },
  low: {
    label: "Low",
    badgeClass: "border-low-edge bg-low-bg text-low-fg",
  },
};

export function SuggestedTeamsList() {
  const {
    reports,
    plans,
    plannerMode,
    planFallbackReason,
    planAnnouncement,
    isPlanning,
  } = useReports();

  const reportByClusterId = new Map(
    reports
      .filter((r) => r.verification_status !== "rejected" && r.error === null)
      .map((r) => [r.cluster_id || r.id, r])
  );

  interface PlanDisplayRow {
    key: string;
    clusterId: string;
    teamName: string;
    withinClusterOrder: number;
    rationale: string;
    unitsLabel: string;
    urgency: Urgency;
    clusterLabel: string;
    checklist: string[];
    requiresVerificationFirst: boolean;
    verificationBlockers: string[];
    isRuleBased: boolean;
  }

  const rows: PlanDisplayRow[] = [];
  for (const plan of plans) {
    const cluster = reportByClusterId.get(plan.clusterId);
    if (!cluster) {
      continue;
    }
    const effective = getEffectiveFields(cluster);
    if (!effective) {
      continue;
    }

    const clusterLabel = effective.location
      ? effective.location
      : `Location unknown — "${cluster.maskedText.slice(0, 48)}${
          cluster.maskedText.length > 48 ? "..." : ""
        }"`;

    if (plan.suggested_teams.length === 0) {
      rows.push({
        key: `${plan.clusterId}-none`,
        clusterId: plan.clusterId,
        teamName: "No response team suggested (verify first)",
        withinClusterOrder: 1,
        rationale:
          effective.people_count === null
            ? "No specific response resource stated yet; people count unknown."
            : "No specific response resource stated yet.",
        unitsLabel: "not specified",
        urgency: effective.urgency,
        clusterLabel,
        checklist: plan.operator_checklist,
        requiresVerificationFirst: plan.requires_verification_first,
        verificationBlockers: plan.verification_blockers,
        isRuleBased: plan.planner_mode === "fallback",
      });
      continue;
    }

    for (const team of plan.suggested_teams) {
      rows.push({
        key: `${plan.clusterId}-${team.resource_category}-${team.priority_order}`,
        clusterId: plan.clusterId,
        teamName: team.team_name,
        withinClusterOrder: team.priority_order,
        rationale: team.rationale,
        unitsLabel: team.suggested_units ?? "not specified",
        urgency: effective.urgency,
        clusterLabel,
        checklist: plan.operator_checklist,
        requiresVerificationFirst: plan.requires_verification_first,
        verificationBlockers: plan.verification_blockers,
        isRuleBased: plan.planner_mode === "fallback",
      });
    }
  }

  const hasFallbackPlan =
    rows.length > 0 &&
    (plannerMode === "fallback" || rows.some((r) => r.isRuleBased));

  return (
    <section aria-labelledby="plan-heading" className="card-surface space-y-4 p-4">
      <div className="sr-only" role="status" aria-live="polite">
        {planAnnouncement}
      </div>

      <div className="flex flex-col gap-2.5 border-b border-line pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="plan-heading" className="text-lg font-bold text-ink">
            Suggested response plan
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {plans.length > 0 && (
              <span
                className={`inline-flex items-center rounded-control-sm border px-2.5 py-0.5 font-semibold ${
                  hasFallbackPlan
                    ? "border-high-edge bg-high-bg text-high-fg"
                    : "border-ver-edge bg-ver-bg text-ver-fg"
                }`}
              >
                {hasFallbackPlan ? "Rule-based" : "Gemini"}
              </span>
            )}
            {isPlanning && (
              <span className="text-xs font-semibold text-brand-hover">
                Updating plan...
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-control-sm border border-high-edge/70 bg-tint px-3 py-1.5 text-xs font-semibold text-brand-hover">
          <Info className="h-3.5 w-3.5 shrink-0 text-brand-hover" aria-hidden="true" />
          <span>Suggestion only. Not dispatched.</span>
        </div>

        {hasFallbackPlan && planFallbackReason && (
          <p className="text-xs font-medium text-high-fg">
            {formatFallbackReasonPlain(planFallbackReason)}
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 rounded-control border border-dashed border-line-input bg-page p-5 text-center">
          <svg
            viewBox="0 0 56 44"
            className="h-10 w-14"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="6"
              y="6"
              width="44"
              height="32"
              rx="8"
              fill="var(--bg-secondary)"
              stroke="var(--border-subtle)"
              strokeWidth="2"
            />
            <circle cx="17" cy="18" r="4" fill="var(--brand-primary)" />
            <rect x="25" y="16" width="18" height="4" rx="2" fill="var(--border-input)" />
            <circle cx="17" cy="28" r="4" fill="var(--bg-tint-orange)" stroke="var(--brand-primary)" strokeWidth="1.5" />
            <rect x="25" y="26" width="14" height="4" rx="2" fill="var(--border-subtle)" />
          </svg>
          <p className="text-xs font-medium text-ink-secondary sm:text-sm">
            No active incident clusters to plan. Submit or restore reports to
            view suggested response teams.
          </p>
        </div>
      ) : (
        <ol className="space-y-3">
          {rows.map((row, index) => {
            const urgencyMeta = URGENCY_BADGE[row.urgency];
            return (
              <li
                key={row.key}
                className="rounded-control border border-line bg-page p-3.5 text-xs"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-6 min-w-[1.65rem] items-center justify-center rounded-full bg-brand px-2 font-bold text-on-brand">
                      #{index + 1}
                    </span>
                    <span className="text-sm font-bold text-ink">
                      {row.teamName}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-semibold ${urgencyMeta.badgeClass}`}
                    >
                      {urgencyMeta.label}
                    </span>
                    {row.isRuleBased && (
                      <span className="rounded-control-sm border border-high-edge bg-high-bg px-2 py-0.5 font-semibold text-high-fg">
                        Rule-based
                      </span>
                    )}
                  </div>

                  <span className="inline-flex items-center gap-1 font-semibold text-brand-hover">
                    <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Suggestion only. Not dispatched.</span>
                  </span>
                </div>

                <div className="mb-2 flex flex-wrap items-center gap-2 text-ink-secondary">
                  <span className="font-semibold text-ink-muted">Cluster:</span>
                  <a
                    href={`#report-card-${row.clusterId}`}
                    className="focus-ring rounded font-semibold text-brand underline hover:text-brand-hover"
                  >
                    {row.clusterLabel}
                  </a>
                  <span aria-hidden="true" className="text-ink-muted">
                    ·
                  </span>
                  <span>
                    <span className="font-semibold text-ink-muted">Units:</span>{" "}
                    <span className="font-bold text-ink">{row.unitsLabel}</span>
                  </span>
                </div>

                {row.requiresVerificationFirst && (
                  <div className="mb-2 rounded-control-sm border border-high-edge bg-high-bg px-2.5 py-2 text-high-fg">
                    <div className="flex items-center gap-1.5 font-bold">
                      <ShieldAlert
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Verify first — after verification</span>
                    </div>
                    {row.verificationBlockers.length > 0 && (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 font-medium">
                        {row.verificationBlockers.map((blocker, bIdx) => (
                          <li key={`${row.key}-blocker-${bIdx}`}>{blocker}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <p className="mb-2 break-words leading-relaxed text-ink">
                  <span className="font-bold text-ink">Rationale: </span>
                  {row.rationale}
                </p>

                {row.checklist.length > 0 && (
                  <div className="rounded-control-sm border border-line bg-surface p-2.5">
                    <p className="mb-1 flex items-center gap-1 font-bold text-ink">
                      <CheckSquare
                        className="h-3.5 w-3.5 text-brand"
                        aria-hidden="true"
                      />
                      Operator checklist:
                    </p>
                    <ul className="list-disc space-y-0.5 pl-4 text-ink-secondary">
                      {row.checklist.map((item, cIdx) => (
                        <li key={`${row.key}-check-${cIdx}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {!row.requiresVerificationFirst && (
                  <div className="mt-2 flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                    <AlertTriangle
                      className="h-3 w-3 shrink-0 text-brand"
                      aria-hidden="true"
                    />
                    <span>
                      Human confirmation required before acting outside system.
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
