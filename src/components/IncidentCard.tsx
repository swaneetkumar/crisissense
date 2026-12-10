"use client";

import { useId, useRef, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  HeartPulse,
  Info,
  MapPin,
  Package,
  Pencil,
  PencilLine,
  RotateCcw,
  ShieldAlert,
  Users,
  XCircle,
} from "lucide-react";
import { EditIncidentDialog } from "@/components/EditIncidentDialog";
import { useReports } from "@/components/ReportsProvider";
import { findImmediateThreatCue, scoreToUrgencyTier } from "@/lib/cues";
import { getMessageHtmlLang } from "@/lib/sanitize";
import {
  formatFallbackReasonPlain,
  getEffectiveFields,
  type OperatorOverrides,
  type StoredReport,
} from "@/lib/store";
import type {
  AuditorMode,
  AuditorVerdict,
  HallucinationFlag,
} from "@/schemas/agents";
import type { Language, Resource, Urgency, VerificationStatus } from "@/schemas/common";

const URGENCY_META: Record<
  Urgency,
  {
    label: string;
    badgeClass: string;
    borderClass: string;
    Icon: typeof AlertOctagon;
  }
> = {
  critical: {
    label: "Critical",
    badgeClass: "border-crit-edge bg-crit-bg text-crit-fg",
    borderClass: "border-l-4 border-l-crit-edge",
    Icon: AlertOctagon,
  },
  high: {
    label: "High",
    badgeClass: "border-high-edge bg-high-bg text-high-fg",
    borderClass: "border-l-4 border-l-high-edge",
    Icon: AlertTriangle,
  },
  medium: {
    label: "Medium",
    badgeClass: "border-med-edge bg-med-bg text-med-fg",
    borderClass: "border-l-4 border-l-med-edge",
    Icon: Clock,
  },
  low: {
    label: "Low",
    badgeClass: "border-low-edge bg-low-bg text-low-fg",
    borderClass: "border-l-4 border-l-low-edge",
    Icon: Info,
  },
};

const VERIFICATION_META: Record<
  VerificationStatus,
  {
    label: string;
    badgeClass: string;
    Icon: typeof ShieldAlert;
  }
> = {
  needs_verification: {
    label: "Needs human verification",
    badgeClass: "border-high-edge bg-high-bg text-high-fg",
    Icon: ShieldAlert,
  },
  confirmed: {
    label: "Verified by operator",
    badgeClass: "border-ver-edge bg-ver-bg text-ver-fg",
    Icon: CheckCircle2,
  },
  edited: {
    label: "Edited by operator",
    badgeClass: "border-ver-edge bg-ver-bg text-ver-fg",
    Icon: PencilLine,
  },
  pending: {
    label: "Pending review",
    badgeClass: "border-line-input bg-secondary text-ink-secondary",
    Icon: Clock,
  },
  rejected: {
    label: "Rejected",
    badgeClass: "border-rej-edge bg-rej-bg text-rej-fg",
    Icon: XCircle,
  },
};

const LANGUAGE_LABELS: Record<Language, string> = {
  hindi: "Hindi",
  bengali_romanized: "Bengali (Romanized)",
  english: "English",
  mixed: "Mixed",
  unknown: "Unknown",
};

const RESOURCE_LABELS: Record<Resource, string> = {
  boat: "Boat",
  ambulance: "Ambulance",
  medical: "Medical",
  food: "Food",
  water: "Water",
  shelter: "Shelter",
  rescue_team: "Rescue team",
  other: "Other",
};

const FLAG_LABELS: Record<HallucinationFlag, string> = {
  HALLUCINATED_LOCATION: "Hallucinated location",
  HALLUCINATED_PEOPLE_COUNT: "Hallucinated people count",
  HALLUCINATED_INJURY: "Hallucinated injury",
  UNGROUNDED_RESOURCE: "Ungrounded resource",
  UNGROUNDED_REASON: "Ungrounded reason",
  ILLEGAL_NULL_LOCATION_MERGE: "Illegal null-location merge",
  PII_RESIDUE: "PII residue",
  INJECTION_CONTAMINATION: "Injection contamination",
};

const AUDITOR_VERDICT_META: Record<
  AuditorVerdict,
  { label: string; badgeClass: string }
> = {
  pass: {
    label: "Audit pass",
    badgeClass: "border-ver-edge bg-ver-bg text-ver-fg",
  },
  needs_review: {
    label: "Audit: needs review",
    badgeClass: "border-high-edge bg-high-bg text-high-fg",
  },
  fail: {
    label: "Audit fail",
    badgeClass: "border-crit-edge bg-crit-bg text-crit-fg",
  },
};

const AUDITOR_MODE_LABELS: Record<AuditorMode, string> = {
  gemini_plus_rules: "Gemini + rules",
  rules_only: "Rules only",
  rules_only_fallback: "Rule-based",
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function IncidentCard({ report }: { report: StoredReport }) {
  const {
    confirmReportById,
    editReportById,
    rejectReportById,
    restoreReportById,
    unmergeReportById,
    startPinOnMap,
    removeReportPinById,
    highlightedReportIds,
  } = useReports();

  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [extractionDetailsOpen, setExtractionDetailsOpen] = useState(false);
  const [mergedOpen, setMergedOpen] = useState(false);
  const [originalAiOpen, setOriginalAiOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmingReject, setConfirmingReject] = useState(false);

  const editButtonRef = useRef<HTMLButtonElement>(null);
  const evidenceRegionId = useId();
  const auditRegionId = useId();
  const extractionDetailsRegionId = useId();
  const mergedRegionId = useId();
  const originalAiRegionId = useId();
  const historyRegionId = useId();

  const effective = getEffectiveFields(report);
  const aiSnapshot = report.ai_snapshot ?? report.extraction;
  if (!effective || !aiSnapshot) {
    return null;
  }

  const urgencyMeta = URGENCY_META[effective.urgency];
  const UrgencyIcon = urgencyMeta.Icon;
  const verifMeta = VERIFICATION_META[report.verification_status];
  const VerifIcon = verifMeta.Icon;
  const confidencePct = Math.round(effective.confidence * 100);
  const isFallback = report.source === "fallback";
  const isSimulated = report.report_origin === "simulation";
  const isHighlighted = highlightedReportIds.includes(report.id);
  const simModeLabel =
    report.simulation_mode === "live_ai"
      ? "Live AI"
      : report.simulation_mode === "live_fallback_replay"
        ? "Recorded fallback"
        : "Replay (no AI)";
  const isRejected = report.verification_status === "rejected";
  const isVerifiedStatus =
    report.verification_status === "confirmed" ||
    report.verification_status === "edited";
  const operatorPin = report.operator_overrides?.operator_pin ?? null;
  const isEdited =
    report.verification_status === "edited" ||
    report.operator_overrides !== null;
  const mergedCount =
    report.member_report_ids.length > 1
      ? report.member_report_ids.length
      : report.members.length;
  const isMerged = report.merged || mergedCount > 1;
  const isPossibleDuplicate =
    report.dedupe_decision === "possible_duplicate" &&
    Boolean(report.possible_duplicate_of);

  let urgencyMismatchNote: string | null = null;
  if (report.prioritization) {
    const score = report.prioritization.priority_score;
    const impliedTier = scoreToUrgencyTier(score);
    if (effective.urgency !== impliedTier) {
      const targetLabel = URGENCY_META[effective.urgency].label;
      const impliedLabel = URGENCY_META[impliedTier].label;
      const baseUrgency = report.prioritization.urgency;
      if (isEdited && effective.urgency !== baseUrgency) {
        urgencyMismatchNote = `Set to ${targetLabel} by operator override (score ${score}/100 implies ${impliedLabel}).`;
      } else if (report.prioritization.disagreement_flagged) {
        urgencyMismatchNote = `Kept the higher ${targetLabel} tier after Prioritizer disagreement (score ${score}/100 implies ${impliedLabel}).`;
      } else if (report.merged) {
        urgencyMismatchNote = `Raised from ${impliedLabel}: highest urgency across merged reports.`;
      } else if (effective.urgency === "high") {
        const matchedCue = findImmediateThreatCue(
          report.maskedText,
          effective.injury_detail
        );
        if (matchedCue) {
          urgencyMismatchNote = `Raised from ${impliedLabel}: threat cue "${matchedCue}" detected.`;
        } else {
          urgencyMismatchNote = `Adjusted from ${impliedLabel} (${score}/100) by Prioritizer rules.`;
        }
      } else if (
        report.prioritization.suspected_prank_or_injection &&
        effective.urgency === "low"
      ) {
        urgencyMismatchNote = `Lowered from ${impliedLabel}: injection or prank signal detected.`;
      } else {
        urgencyMismatchNote = `Adjusted from ${impliedLabel} (${score}/100) by Prioritizer rules.`;
      }
    }
  }

  const injuryStatus =
    effective.injuries === true
      ? "Injuries reported"
      : effective.injuries === false
        ? "No injuries reported"
        : "Unknown";

  const handleSaveEdit = (overrides: OperatorOverrides) => {
    editReportById(report.id, overrides);
    setEditOpen(false);
  };

  const handleConfirmReject = () => {
    rejectReportById(report.id);
    setConfirmingReject(false);
  };

  return (
    <article
      id={`report-card-${report.id}`}
      tabIndex={-1}
      className={`card-surface focus-ring p-4 transition-colors ${urgencyMeta.borderClass} ${
        isHighlighted ? "bg-tint/60 ring-2 ring-brand" : ""
      }`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${urgencyMeta.badgeClass}`}
          >
            <UrgencyIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {urgencyMeta.label}
          </span>

          {isSimulated && (
            <span className="rounded-full border border-dashed border-sim-edge bg-sim-bg px-2.5 py-0.5 text-xs font-semibold text-sim-fg">
              Simulated · {simModeLabel}
            </span>
          )}

          {report.prioritization && (
            <span className="rounded-control-sm border border-line bg-secondary px-2 py-0.5 text-xs font-bold text-ink">
              Score {report.prioritization.priority_score}/100
            </span>
          )}

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${verifMeta.badgeClass}`}
          >
            <VerifIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {verifMeta.label}
          </span>

          {report.audit && report.audit.verdict !== "pass" && (
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${AUDITOR_VERDICT_META[report.audit.verdict].badgeClass}`}
            >
              {AUDITOR_VERDICT_META[report.audit.verdict].label}
            </span>
          )}

          {isMerged && (
            <span className="rounded-full border border-merg-edge bg-merg-bg px-2.5 py-0.5 text-xs font-semibold text-merg-fg">
              {mergedCount} reports merged
            </span>
          )}

          {isPossibleDuplicate && (
            <span className="rounded-full border border-high-edge bg-high-bg px-2.5 py-0.5 text-xs font-semibold text-high-fg">
              Possible duplicate: review
            </span>
          )}

          <span className="rounded-control-sm border border-line bg-page px-2 py-0.5 text-xs font-medium text-ink-secondary">
            {LANGUAGE_LABELS[effective.language]}
          </span>

          <span className="rounded-control-sm border border-line bg-page px-2 py-0.5 text-xs font-semibold text-ink-secondary">
            {confidencePct}% confidence
          </span>
        </div>

        <time dateTime={report.receivedAt} className="text-xs font-medium text-ink-muted">
          {formatTime(report.receivedAt)}
        </time>
      </div>

      {report.verification_status === "needs_verification" &&
        report.verification_reasons.length > 0 && (
          <div className="mb-3 rounded-control border border-high-edge bg-high-bg px-3 py-2 text-xs text-high-fg">
            <p className="font-bold text-high-fg">Verification flags:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 font-medium">
              {report.verification_reasons.map((reason, idx) => (
                <li key={`${reason}-${idx}`}>{reason}</li>
              ))}
            </ul>
          </div>
        )}

      <p
        lang={getMessageHtmlLang(effective.language, report.maskedText)}
        className="mb-3 break-words rounded-control border border-line bg-page p-3 text-sm leading-relaxed text-ink"
      >
        {report.maskedText}
      </p>

      {isPossibleDuplicate && report.possible_duplicate_of && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-high-edge bg-tint px-3 py-2 text-xs text-brand-hover">
          <span className="font-medium">
            {report.possible_duplicate_reason ??
              "Potential duplicate of an existing incident cluster."}
          </span>
          <a
            href={`#report-card-${report.possible_duplicate_of}`}
            className="focus-ring rounded font-bold text-brand underline hover:text-brand-hover"
          >
            View matching report
          </a>
        </div>
      )}

      <div className="mb-3 rounded-control border border-line bg-secondary/55 px-3 py-2.5 text-xs leading-relaxed text-ink-secondary">
        {report.prioritization ? (
          <>
            <div>
              <span className="font-bold text-ink">Priority reason: </span>
              <span className="font-medium text-ink">
                {report.prioritization.priority_reason}
              </span>
            </div>
            {urgencyMismatchNote && (
              <p className="mt-1.5 font-semibold text-brand-hover">
                {urgencyMismatchNote}
              </p>
            )}
            {report.prioritization.priority_factors.length > 0 && (
              <ul
                aria-label="Priority factors"
                className="mt-2 flex flex-wrap gap-1.5"
              >
                {report.prioritization.priority_factors.map((factor, idx) => (
                  <li
                    key={`${factor}-${idx}`}
                    className="rounded-control-sm border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary"
                  >
                    {factor}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <span className="font-bold text-ink">Reason: </span>
            <span className="font-medium text-ink">{effective.reason}</span>
          </>
        )}
      </div>

      <dl className="mb-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
        <div className="rounded-control-sm border border-line bg-page p-2.5">
          <dt className="mb-1 flex items-center gap-1.5 font-semibold text-ink-muted">
            <MapPin className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Location
          </dt>
          <dd className="font-semibold text-ink">
            {effective.location ? (
              effective.location
            ) : (
              <span className="font-medium italic text-ink-muted">
                Location unknown
              </span>
            )}
          </dd>
        </div>

        <div className="rounded-control-sm border border-line bg-page p-2.5">
          <dt className="mb-1 flex items-center gap-1.5 font-semibold text-ink-muted">
            <Users className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            People count
          </dt>
          <dd className="font-semibold text-ink">
            {effective.people_count !== null ? (
              <>
                <span>{effective.people_count}</span>
                {report.people_count_note && (
                  <span className="ml-1.5 text-xs font-medium text-merg-fg">
                    ({report.people_count_note})
                  </span>
                )}
              </>
            ) : (
              <span className="font-medium text-ink-muted">Unknown</span>
            )}
          </dd>
        </div>

        <div className="rounded-control-sm border border-line bg-page p-2.5">
          <dt className="mb-1 flex items-center gap-1.5 font-semibold text-ink-muted">
            <HeartPulse className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Injuries
          </dt>
          <dd className="font-semibold text-ink">
            <span>{injuryStatus}</span>
            {effective.injuries === true && effective.injury_detail && (
              <span className="mt-1 block font-semibold text-crit-fg">
                {effective.injury_detail}
              </span>
            )}
          </dd>
        </div>

        <div className="rounded-control-sm border border-line bg-page p-2.5">
          <dt className="mb-1 flex items-center gap-1.5 font-semibold text-ink-muted">
            <Package className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Resources needed
          </dt>
          <dd className="flex flex-wrap gap-1.5">
            {effective.resources_needed.length > 0 ? (
              effective.resources_needed.map((resource) => (
                <span
                  key={resource}
                  className="inline-flex rounded-full border border-brand/50 bg-tint px-2.5 py-0.5 text-xs font-semibold text-brand-hover"
                >
                  {RESOURCE_LABELS[resource]}
                </span>
              ))
            ) : (
              <span className="font-medium text-ink-muted">None stated</span>
            )}
          </dd>
        </div>
      </dl>

      <div className="mb-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {!isRejected ? (
          <>
            <button
              type="button"
              onClick={() => confirmReportById(report.id)}
              disabled={report.verification_status === "confirmed"}
              className="btn-primary px-3.5 py-2 text-xs"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              Confirm
            </button>

            <button
              ref={editButtonRef}
              type="button"
              onClick={() => setEditOpen(true)}
              className="btn-secondary px-3.5 py-2 text-xs"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit
            </button>

            {isVerifiedStatus && effective.location && (
              <>
                <button
                  type="button"
                  onClick={() => startPinOnMap(report.id)}
                  className="btn-secondary px-3.5 py-2 text-xs"
                >
                  <MapPin className="h-4 w-4 text-brand" aria-hidden="true" />
                  {operatorPin ? "Move map pin" : "Pin on map"}
                </button>

                {operatorPin && (
                  <button
                    type="button"
                    onClick={() => removeReportPinById(report.id)}
                    className="btn-secondary px-3 py-2 text-xs"
                  >
                    Remove map pin
                  </button>
                )}
              </>
            )}

            {isMerged && (
              <button
                type="button"
                onClick={() => unmergeReportById(report.id)}
                className="btn-secondary px-3.5 py-2 text-xs"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Unmerge
              </button>
            )}

            {!confirmingReject ? (
              <button
                type="button"
                onClick={() => setConfirmingReject(true)}
                className="btn-danger px-3.5 py-2 text-xs"
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Reject
              </button>
            ) : (
              <div
                role="group"
                aria-label="Confirm reject report"
                className="flex flex-wrap items-center gap-2 rounded-control border border-crit-edge bg-crit-bg px-2.5 py-1 text-xs"
              >
                <span className="font-semibold text-crit-fg">
                  Reject report?
                </span>
                <button
                  type="button"
                  onClick={handleConfirmReject}
                  className="btn-danger-solid px-3 py-1 text-xs"
                >
                  Confirm reject
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReject(false)}
                  className="btn-secondary px-3 py-1 text-xs"
                >
                  Cancel
                </button>
              </div>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={() => restoreReportById(report.id)}
            className="btn-secondary px-3.5 py-2 text-xs"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Restore
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-control-sm border px-2 py-0.5 font-semibold ${
              isFallback
                ? "border-high-edge bg-high-bg text-high-fg"
                : "border-ver-edge bg-ver-bg text-ver-fg"
            }`}
          >
            {isFallback ? "Rule-based fallback" : "Gemini"}
          </span>

          {isFallback && (
            <span className="font-medium text-high-fg">
              {formatFallbackReasonPlain(report.fallback_reason)}
            </span>
          )}

          {report.prioritization?.prioritizer_mode === "fallback" && (
            <span className="inline-flex items-center rounded-control-sm border border-high-edge bg-high-bg px-2 py-0.5 font-semibold text-high-fg">
              Prioritizer: Rule-based
            </span>
          )}

          {report.audit?.auditor_mode === "rules_only_fallback" && (
            <span className="inline-flex items-center rounded-control-sm border border-high-edge bg-high-bg px-2 py-0.5 font-semibold text-high-fg">
              Auditor: Rule-based
            </span>
          )}

          <span className="font-medium text-ink-muted">
            {report.promptVersion}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-expanded={evidenceOpen}
            aria-controls={evidenceRegionId}
            onClick={() => setEvidenceOpen((prev) => !prev)}
            className="disclosure-summary disclosure-row focus-ring"
          >
            Evidence ({effective.evidence_quotes.length})
            {evidenceOpen ? (
              <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {report.audit && (
            <button
              type="button"
              aria-expanded={auditOpen}
              aria-controls={auditRegionId}
              onClick={() => setAuditOpen((prev) => !prev)}
              className="disclosure-summary disclosure-row focus-ring"
            >
              Audit (
              {report.audit.hallucination_flags.length > 0
                ? `${report.audit.hallucination_flags.length} ${report.audit.hallucination_flags.length === 1 ? "flag" : "flags"}`
                : report.audit.verdict === "pass"
                  ? "Pass"
                  : "Review"}
              )
              {auditOpen ? (
                <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          {report.prioritization && (
            <button
              type="button"
              aria-expanded={extractionDetailsOpen}
              aria-controls={extractionDetailsRegionId}
              onClick={() => setExtractionDetailsOpen((prev) => !prev)}
              className="disclosure-summary disclosure-row focus-ring"
            >
              Extraction details
              {extractionDetailsOpen ? (
                <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          {isMerged && (
            <button
              type="button"
              aria-expanded={mergedOpen}
              aria-controls={mergedRegionId}
              onClick={() => setMergedOpen((prev) => !prev)}
              className="disclosure-summary focus-ring rounded-control-sm border border-merg-edge bg-merg-bg text-merg-fg"
            >
              Merged messages ({report.members.length})
              {mergedOpen ? (
                <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          {isEdited && (
            <button
              type="button"
              aria-expanded={originalAiOpen}
              aria-controls={originalAiRegionId}
              onClick={() => setOriginalAiOpen((prev) => !prev)}
              className="disclosure-summary disclosure-row focus-ring"
            >
              Original AI values
              {originalAiOpen ? (
                <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            aria-expanded={historyOpen}
            aria-controls={historyRegionId}
            onClick={() => setHistoryOpen((prev) => !prev)}
            className="disclosure-summary disclosure-row focus-ring"
          >
            History ({report.event_log.length})
            {historyOpen ? (
              <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {evidenceOpen && (
        <div
          id={evidenceRegionId}
          className="disclosure-row mt-2.5 p-3 text-xs"
        >
          {effective.evidence_quotes.length > 0 ? (
            <ul className="space-y-1.5 text-ink-secondary">
              {effective.evidence_quotes.map((ev, idx) => (
                <li key={`${ev.field}-${idx}`} className="break-words">
                  <span className="font-bold text-ink">{ev.field}:</span>{" "}
                  <span>&ldquo;{ev.quote}&rdquo;</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted">No evidence quotes recorded.</p>
          )}
        </div>
      )}

      {report.audit && auditOpen && (
        <div
          id={auditRegionId}
          className="disclosure-row mt-2.5 space-y-2 p-3 text-xs text-ink-secondary"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex rounded-full border px-2 py-0.5 font-semibold ${AUDITOR_VERDICT_META[report.audit.verdict].badgeClass}`}
            >
              {AUDITOR_VERDICT_META[report.audit.verdict].label}
            </span>
            <span className="rounded-control-sm border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
              Auditor: {AUDITOR_MODE_LABELS[report.audit.auditor_mode]}
            </span>
          </div>

          {report.audit.hallucination_flags.length > 0 ? (
            <div>
              <p className="font-bold text-high-fg">Flags:</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {report.audit.hallucination_flags.map((flag) => (
                  <li
                    key={flag}
                    className="rounded-control-sm border border-high-edge bg-high-bg px-2 py-0.5 text-[11px] font-semibold text-high-fg"
                  >
                    {FLAG_LABELS[flag]}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="font-semibold text-ver-fg">
              No hallucination flags raised.
            </p>
          )}

          {report.audit.quarantine_details.length > 0 && (
            <div>
              <p className="font-bold text-crit-fg">Quarantined fields:</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-ink">
                {report.audit.quarantine_details.map((item, idx) => (
                  <li key={`${item.field}-${idx}`} className="break-words">
                    <span className="font-bold text-ink">{item.field}</span> (
                    {item.removed_value}): {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.audit.invariant_violations.length > 0 && (
            <div>
              <p className="font-bold text-crit-fg">Invariant violations:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink">
                {report.audit.invariant_violations.map((viol, idx) => (
                  <li key={`${viol}-${idx}`}>{viol}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="break-words text-ink-secondary">
            <span className="font-bold text-ink">Notes: </span>
            {report.audit.audit_notes}
          </p>
        </div>
      )}

      {report.prioritization && extractionDetailsOpen && (
        <div
          id={extractionDetailsRegionId}
          className="disclosure-row mt-2.5 p-3 text-xs text-ink-secondary"
        >
          <p className="break-words">
            <span className="font-bold text-ink">Extraction reason: </span>
            <span>{effective.reason}</span>
          </p>
          {report.prioritization.disagreement_flagged && (
            <p className="mt-1.5 font-semibold text-high-fg">
              Prioritizer disagreed strongly with initial extraction urgency;
              kept the higher urgency tier for operator safety.
            </p>
          )}
        </div>
      )}

      {isMerged && mergedOpen && (
        <div
          id={mergedRegionId}
          className="mt-2.5 rounded-control-sm border border-merg-edge bg-merg-bg/45 p-3 text-xs text-ink"
        >
          <p className="mb-2 font-bold text-merg-fg">
            Merged member messages ({report.members.length})
          </p>
          <ul className="space-y-2">
            {report.members.map((member) => {
              const memberConfPct = Math.round(
                (member.extraction?.confidence ?? 0) * 100
              );
              return (
                <li
                  key={member.id}
                  className="rounded-control-sm border border-line bg-surface p-2"
                >
                  <p
                    lang={getMessageHtmlLang(
                      member.extraction?.language,
                      member.maskedText
                    )}
                    className="break-words text-ink"
                  >
                    {member.maskedText}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] font-medium text-ink-muted">
                    <span>{memberConfPct}% confidence</span>
                    <time dateTime={member.receivedAt}>
                      {formatTime(member.receivedAt)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {isEdited && originalAiOpen && (
        <div
          id={originalAiRegionId}
          className="disclosure-row mt-2.5 p-3 text-xs text-ink-secondary"
        >
          <p className="mb-1.5 font-bold text-ink">Immutable AI Snapshot</p>
          <ul className="space-y-1">
            <li>
              <span className="font-medium text-ink-muted">Location:</span>{" "}
              {aiSnapshot.location ?? "Location unknown"}
            </li>
            <li>
              <span className="font-medium text-ink-muted">People count:</span>{" "}
              {aiSnapshot.people_count ?? "Unknown"}
            </li>
            <li>
              <span className="font-medium text-ink-muted">Injuries:</span>{" "}
              {aiSnapshot.injuries === true
                ? `Yes${aiSnapshot.injury_detail ? ` (${aiSnapshot.injury_detail})` : ""}`
                : aiSnapshot.injuries === false
                  ? "No"
                  : "Unknown"}
            </li>
            <li>
              <span className="font-medium text-ink-muted">Resources:</span>{" "}
              {aiSnapshot.resources_needed.length > 0
                ? aiSnapshot.resources_needed.join(", ")
                : "None stated"}
            </li>
            <li>
              <span className="font-medium text-ink-muted">Urgency:</span>{" "}
              {aiSnapshot.urgency}
            </li>
          </ul>
        </div>
      )}

      {historyOpen && (
        <div
          id={historyRegionId}
          className="disclosure-row mt-2.5 p-3 text-xs"
        >
          <ul className="space-y-1.5 text-ink-secondary">
            {report.event_log.map((entry, idx) => (
              <li key={`${entry.at}-${idx}`} className="break-words">
                <span className="font-medium text-ink-muted">
                  [{formatTime(entry.at)}]
                </span>{" "}
                <span className="font-bold text-ink">{entry.action}:</span>{" "}
                <span>{entry.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {editOpen && (
        <EditIncidentDialog
          report={report}
          returnFocusRef={editButtonRef}
          onClose={() => setEditOpen(false)}
          onSave={handleSaveEdit}
        />
      )}
    </article>
  );
}
