import { z } from "zod";
import { buildDeterministicBatchPlan } from "@/lib/capabilities";
import { maskPII } from "@/lib/pii";
import {
  aggregateClusterMembers,
  type ClusterAggregationMember,
} from "@/lib/cluster";
import { canAttemptMerge } from "@/lib/normalize";
import { needsVerification } from "@/lib/verification";
import {
  AuditorOutputSchema,
  DedupeDecisionEnum,
  DeduperOutputSchema,
  ExistingClusterSummarySchema,
  ExtractorOutputSchema,
  PlannerOutputSchema,
  PrioritizerOutputSchema,
  normalizeNullSentinel,
  type DeduperOutput,
  type ExistingClusterSummary,
  type ExtractorOutput,
  type PlannerInput,
  type PlannerOutput,
} from "@/schemas/agents";
import {
  AuditorSummarySchema,
  DeduperSummarySchema,
  MAX_EXISTING_CLUSTERS,
  MAX_PLAN_CLUSTERS,
  PlannerSummarySchema,
  TriageSummarySchema,
  type ClusterAuditItem,
  type PlannerSummary,
  type TriageResponse,
  type TriageResultItem,
} from "@/schemas/api";
import {
  ResourceEnum,
  UrgencyEnum,
  VerificationStatusEnum,
  type Language,
  type Resource,
  type Urgency,
  type VerificationStatus,
} from "@/schemas/common";

export const STORAGE_KEY = "crisissense.reports.v4";

const NullableTrimmedStringSchema = z.preprocess(
  normalizeNullSentinel,
  z.string().trim().min(1).nullable()
);

const NullablePositiveIntSchema = z.preprocess(
  normalizeNullSentinel,
  z.number().int().positive().nullable()
);

const NullableBooleanSchema = z.preprocess(
  normalizeNullSentinel,
  z.boolean().nullable()
);

export const INDIA_PIN_BOUNDS = {
  minLat: 6.0,
  maxLat: 37.5,
  minLng: 68.0,
  maxLng: 97.5,
} as const;

export const OperatorPinSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    set_at: z.string().datetime({ offset: true }),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.lat < INDIA_PIN_BOUNDS.minLat ||
      val.lat > INDIA_PIN_BOUNDS.maxLat ||
      val.lng < INDIA_PIN_BOUNDS.minLng ||
      val.lng > INDIA_PIN_BOUNDS.maxLng
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Coordinates must be inside India (${INDIA_PIN_BOUNDS.minLat}°–${INDIA_PIN_BOUNDS.maxLat}° N, ${INDIA_PIN_BOUNDS.minLng}°–${INDIA_PIN_BOUNDS.maxLng}° E).`,
      });
    }
  });
export type OperatorPin = z.infer<typeof OperatorPinSchema>;

export const OperatorOverridesSchema = z.object({
  location: NullableTrimmedStringSchema,
  people_count: NullablePositiveIntSchema,
  injuries: NullableBooleanSchema,
  injury_detail: NullableTrimmedStringSchema,
  resources_needed: z.array(ResourceEnum),
  urgency: UrgencyEnum,
  operator_pin: OperatorPinSchema.nullable().optional(),
});
export type OperatorOverrides = z.infer<typeof OperatorOverridesSchema>;

export const OperatorEditInputSchema = z
  .object({
    location: z.string().max(200),
    people_count: z.string(),
    injuries: z.enum(["unknown", "true", "false"]),
    injury_detail: z.string().max(200),
    resources_needed: z.array(ResourceEnum),
    urgency: UrgencyEnum,
  })
  .superRefine((val, ctx) => {
    const trimmedCount = val.people_count.trim();
    if (trimmedCount.length > 0) {
      if (!/^[1-9]\d*$/.test(trimmedCount)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["people_count"],
          message: "People count must be blank (Unknown) or a positive whole number.",
        });
      } else {
        const parsed = Number(trimmedCount);
        if (!Number.isSafeInteger(parsed) || parsed <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["people_count"],
            message: "People count must be a valid positive whole number.",
          });
        }
      }
    }
  });
export type OperatorEditInput = z.infer<typeof OperatorEditInputSchema>;

export function parseOperatorEditForm(
  raw: OperatorEditInput
):
  | { success: true; data: OperatorOverrides }
  | { success: false; fieldErrors: Partial<Record<keyof OperatorEditInput, string>> } {
  const checked = OperatorEditInputSchema.safeParse(raw);
  if (!checked.success) {
    const fieldErrors: Partial<Record<keyof OperatorEditInput, string>> = {};
    for (const issue of checked.error.issues) {
      const key = issue.path[0] as keyof OperatorEditInput | undefined;
      if (key && !fieldErrors[key]) {
        fieldErrors[key] = issue.message;
      }
    }
    return { success: false, fieldErrors };
  }

  const valid = checked.data;
  const trimmedLoc = maskPII(valid.location.trim()).maskedText.trim();
  const trimmedCount = valid.people_count.trim();
  const injuriesVal =
    valid.injuries === "true"
      ? true
      : valid.injuries === "false"
        ? false
        : null;
  const trimmedDetail = maskPII(valid.injury_detail.trim()).maskedText.trim();

  return {
    success: true,
    data: OperatorOverridesSchema.parse({
      location: trimmedLoc.length > 0 ? trimmedLoc : null,
      people_count:
        trimmedCount.length > 0 ? Number.parseInt(trimmedCount, 10) : null,
      injuries: injuriesVal,
      injury_detail:
        injuriesVal === true && trimmedDetail.length > 0 ? trimmedDetail : null,
      resources_needed: valid.resources_needed,
      urgency: valid.urgency,
    }),
  };
}

export const EventLogEntrySchema = z.object({
  at: z.string(),
  action: z.string().min(1),
  detail: z.string(),
});
export type EventLogEntry = z.infer<typeof EventLogEntrySchema>;

export const ActiveVerificationStatusEnum = z.enum([
  "pending",
  "needs_verification",
  "confirmed",
  "edited",
]);

export const ReportOriginEnum = z.enum(["operator", "simulation"]);
export type ReportOrigin = z.infer<typeof ReportOriginEnum>;

export const SimulationModeTagEnum = z.enum([
  "replay",
  "live_ai",
  "live_fallback_replay",
]);
export type SimulationModeTag = z.infer<typeof SimulationModeTagEnum>;

export interface SimulationItemMeta {
  report_origin: ReportOrigin;
  simulation_id: string | null;
  simulation_mode: SimulationModeTag | null;
  simulation_offset_minutes: number | null;
  simulation_fallback_reason: string | null;
}

export const ClusterMemberSchema = z.object({
  id: z.string().min(1),
  maskedText: z.string(),
  receivedAt: z.string(),
  ai_snapshot: ExtractorOutputSchema.nullable(),
  extraction: ExtractorOutputSchema.nullable(),
  prioritization: PrioritizerOutputSchema.nullable(),
  audit: AuditorOutputSchema.nullable(),
  final_urgency: UrgencyEnum.nullable(),
  operator_overrides: OperatorOverridesSchema.nullable(),
  verification_status: VerificationStatusEnum,
  previous_verification_status: ActiveVerificationStatusEnum.nullable(),
  verification_reasons: z.array(z.string()),
  event_log: z.array(EventLogEntrySchema),
  source: z.enum(["gemini", "fallback"]).nullable(),
  fallback_reason: z.string().nullable(),
  promptVersion: z.string(),
  model: z.string(),
  piiRedactedCount: z.number().int().nonnegative(),
  injectionSignals: z.array(z.string()),
  report_origin: ReportOriginEnum.optional(),
  simulation_id: z.string().nullable().optional(),
  simulation_mode: SimulationModeTagEnum.nullable().optional(),
  simulation_offset_minutes: z.number().min(0).max(600).nullable().optional(),
  simulation_fallback_reason: z.string().nullable().optional(),
  reviewed_sim_minutes: z.number().min(0).max(600).nullable().optional(),
});
export type ClusterMember = z.infer<typeof ClusterMemberSchema>;

export const StoredReportSchema = z.object({
  id: z.string().min(1),
  maskedText: z.string(),
  receivedAt: z.string(),
  ai_snapshot: ExtractorOutputSchema.nullable(),
  extraction: ExtractorOutputSchema.nullable(),
  prioritization: PrioritizerOutputSchema.nullable(),
  audit: AuditorOutputSchema.nullable(),
  final_urgency: UrgencyEnum.nullable(),
  operator_overrides: OperatorOverridesSchema.nullable(),
  verification_status: VerificationStatusEnum,
  previous_verification_status: ActiveVerificationStatusEnum.nullable(),
  verification_reasons: z.array(z.string()),
  event_log: z.array(EventLogEntrySchema),
  source: z.enum(["gemini", "fallback"]).nullable(),
  fallback_reason: z.string().nullable(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
  promptVersion: z.string(),
  model: z.string(),
  piiRedactedCount: z.number().int().nonnegative(),
  injectionSignals: z.array(z.string()),
  cluster_id: z.string().default(""),
  member_report_ids: z.array(z.string().min(1)).default([]),
  members: z.array(ClusterMemberSchema).default([]),
  merged: z.boolean().default(false),
  dedupe: DeduperOutputSchema.nullable().default(null),
  dedupe_decision: DedupeDecisionEnum.nullable().default(null),
  possible_duplicate_of: z.string().min(1).nullable().default(null),
  possible_duplicate_reason: z.string().nullable().default(null),
  people_count_note: z.string().nullable().default(null),
  cluster_audit_notes: z.array(z.string()).default([]),
  report_origin: ReportOriginEnum.optional(),
  simulation_id: z.string().nullable().optional(),
  simulation_mode: SimulationModeTagEnum.nullable().optional(),
  simulation_offset_minutes: z.number().min(0).max(600).nullable().optional(),
  simulation_fallback_reason: z.string().nullable().optional(),
  reviewed_sim_minutes: z.number().min(0).max(600).nullable().optional(),
});
export type StoredReport = z.infer<typeof StoredReportSchema>;

export const LastRunSummarySchema = z.object({
  gemini: z.number().int().nonnegative(),
  fallback: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  fallback_used: z.boolean(),
  model: z.string(),
  promptVersion: z.string(),
  ranAt: z.string(),
  prioritizer_summary: TriageSummarySchema.optional(),
  auditor_summary: AuditorSummarySchema.optional(),
  deduper_summary: DeduperSummarySchema.optional(),
  planner_summary: PlannerSummarySchema.optional(),
});
export type LastRunSummary = z.infer<typeof LastRunSummarySchema>;

export const StoredStateSchema = z.object({
  version: z.literal(4),
  reports: z.array(StoredReportSchema),
  lastRunSummary: LastRunSummarySchema.nullable(),
  plans: z.array(PlannerOutputSchema).optional(),
  plannerSummary: PlannerSummarySchema.nullable().optional(),
});
export type StoredState = z.infer<typeof StoredStateSchema>;

export const EMPTY_STORED_STATE: StoredState = {
  version: 4,
  reports: [],
  lastRunSummary: null,
  plans: [],
  plannerSummary: null,
};

export function loadStoredState(): StoredState {
  if (typeof window === "undefined") {
    return EMPTY_STORED_STATE;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return EMPTY_STORED_STATE;
    }
    const parsedJson = JSON.parse(raw) as unknown;
    const validated = StoredStateSchema.safeParse(parsedJson);
    if (!validated.success) {
      return EMPTY_STORED_STATE;
    }
    return validated.data;
  } catch {
    return EMPTY_STORED_STATE;
  }
}

export function saveStoredState(state: StoredState): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    const validated = StoredStateSchema.safeParse(state);
    if (!validated.success) {
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(validated.data));
  } catch {
    // Ignore storage quota or private-browsing write errors gracefully.
  }
}

export function clearStoredState(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully.
  }
}

export interface EffectiveReportFields {
  language: Language;
  location: string | null;
  people_count: number | null;
  injuries: boolean | null;
  injury_detail: string | null;
  resources_needed: Resource[];
  urgency: Urgency;
  confidence: number;
  reason: string;
  evidence_quotes: ExtractorOutput["evidence_quotes"];
}

export function getEffectiveFields(
  report: StoredReport
): EffectiveReportFields | null {
  const base = report.extraction ?? report.ai_snapshot;
  if (!base) {
    return null;
  }
  const baseUrgency =
    report.final_urgency ?? report.prioritization?.urgency ?? base.urgency;
  const overrides = report.operator_overrides;
  if (!overrides) {
    return {
      language: base.language,
      location: base.location,
      people_count: base.people_count,
      injuries: base.injuries,
      injury_detail: base.injury_detail,
      resources_needed: base.resources_needed,
      urgency: baseUrgency,
      confidence: base.confidence,
      reason: base.reason,
      evidence_quotes: base.evidence_quotes,
    };
  }
  return {
    language: base.language,
    location: overrides.location,
    people_count: overrides.people_count,
    injuries: overrides.injuries,
    injury_detail: overrides.injury_detail,
    resources_needed: overrides.resources_needed,
    urgency: overrides.urgency,
    confidence: base.confidence,
    reason: base.reason,
    evidence_quotes: base.evidence_quotes,
  };
}

export function getVerifiedLocations(
  reports: readonly StoredReport[]
): Array<{ report: StoredReport; location: string; urgency: Urgency }> {
  const verified: Array<{
    report: StoredReport;
    location: string;
    urgency: Urgency;
  }> = [];

  for (const report of reports) {
    if (
      report.error !== null ||
      (report.verification_status !== "confirmed" &&
        report.verification_status !== "edited")
    ) {
      continue;
    }
    const effective = getEffectiveFields(report);
    if (!effective || !effective.location || !effective.location.trim()) {
      continue;
    }
    verified.push({
      report,
      location: effective.location,
      urgency: effective.urgency,
    });
  }

  return verified;
}

export function triageItemToStoredReport(
  item: TriageResultItem,
  meta: {
    model: string;
    promptVersion: string;
    receivedAt: string;
    simulation?: SimulationItemMeta;
  }
): StoredReport {
  const simMeta: SimulationItemMeta = meta.simulation ?? {
    report_origin: "operator",
    simulation_id: null,
    simulation_mode: null,
    simulation_offset_minutes: null,
    simulation_fallback_reason: null,
  };

  if ("error" in item) {
    return {
      id: item.messageId,
      maskedText: item.maskedText,
      receivedAt: meta.receivedAt,
      ai_snapshot: null,
      extraction: null,
      prioritization: null,
      audit: null,
      final_urgency: null,
      operator_overrides: null,
      verification_status: "needs_verification",
      previous_verification_status: null,
      verification_reasons: ["Extraction failed or unavailable"],
      event_log: [
        {
          at: meta.receivedAt,
          action: "Triaged",
          detail: "Extraction failed; awaiting retry",
        },
      ],
      source: null,
      fallback_reason: null,
      error: item.error,
      errorCode: item.errorCode ?? null,
      promptVersion: meta.promptVersion,
      model: meta.model,
      piiRedactedCount: item.piiRedactedCount,
      injectionSignals: item.injectionSignals,
      cluster_id: item.messageId,
      member_report_ids: [item.messageId],
      members: [],
      merged: false,
      dedupe: null,
      dedupe_decision: null,
      possible_duplicate_of: null,
      possible_duplicate_reason: null,
      people_count_note: null,
      cluster_audit_notes: [],
      ...simMeta,
      reviewed_sim_minutes: null,
    };
  }

  const cleanedExtraction = structuredClone(item.extraction);
  const rawSnapshot = structuredClone(item.raw_extraction ?? item.extraction);
  const prioritization = item.prioritization
    ? structuredClone(item.prioritization)
    : null;
  const audit = item.audit ? structuredClone(item.audit) : null;
  const dedupe = item.dedupe ? structuredClone(item.dedupe) : null;
  const finalUrgency =
    item.final_urgency ?? prioritization?.urgency ?? cleanedExtraction.urgency;

  const verif = needsVerification({
    maskedText: item.maskedText,
    extraction: cleanedExtraction,
    prioritization,
    audit,
    dedupe,
    source: cleanedExtraction.extraction_mode,
    injectionSignals: item.injectionSignals,
  });

  const initialStatus: VerificationStatus = verif.needs
    ? "needs_verification"
    : "pending";

  const eventLog: EventLogEntry[] = [
    {
      at: meta.receivedAt,
      action: "Triaged",
      detail: verif.needs
        ? `Flagged for verification (${verif.reasons.join("; ")})`
        : "Initial triage complete",
    },
  ];

  if (audit && audit.quarantine_details.length > 0) {
    for (const q of audit.quarantine_details) {
      eventLog.push({
        at: meta.receivedAt,
        action: "Auditor quarantined field",
        detail: `${q.field}: ${q.reason}`,
      });
    }
  }

  if (dedupe?.merge_blocked_reason) {
    eventLog.push({
      at: meta.receivedAt,
      action: "Merge blocked",
      detail: `${dedupe.merge_blocked_reason}: ${dedupe.dedupe_reason}`,
    });
  } else if (dedupe?.decision === "possible_duplicate") {
    eventLog.push({
      at: meta.receivedAt,
      action: "Possible duplicate",
      detail: dedupe.dedupe_reason,
    });
  }

  if (item.cluster_audit && item.cluster_audit.verdict !== "pass") {
    eventLog.push({
      at: meta.receivedAt,
      action: "Cluster auditor alert",
      detail: item.cluster_audit.audit_notes,
    });
  }

  const memberSnapshot: ClusterMember = {
    id: item.messageId,
    maskedText: item.maskedText,
    receivedAt: meta.receivedAt,
    ai_snapshot: rawSnapshot,
    extraction: cleanedExtraction,
    prioritization,
    audit,
    final_urgency: finalUrgency,
    operator_overrides: null,
    verification_status: initialStatus,
    previous_verification_status: null,
    verification_reasons: [...verif.reasons],
    event_log: structuredClone(eventLog),
    source: cleanedExtraction.extraction_mode,
    fallback_reason: cleanedExtraction.fallback_reason,
    promptVersion: meta.promptVersion,
    model: meta.model,
    piiRedactedCount: item.piiRedactedCount,
    injectionSignals: [...item.injectionSignals],
    ...simMeta,
    reviewed_sim_minutes: null,
  };

  return {
    id: item.messageId,
    maskedText: item.maskedText,
    receivedAt: meta.receivedAt,
    ai_snapshot: rawSnapshot,
    extraction: cleanedExtraction,
    prioritization,
    audit,
    final_urgency: finalUrgency,
    operator_overrides: null,
    verification_status: initialStatus,
    previous_verification_status: null,
    verification_reasons: verif.reasons,
    event_log: eventLog,
    source: cleanedExtraction.extraction_mode,
    fallback_reason: cleanedExtraction.fallback_reason,
    error: null,
    errorCode: null,
    promptVersion: meta.promptVersion,
    model: meta.model,
    piiRedactedCount: item.piiRedactedCount,
    injectionSignals: item.injectionSignals,
    cluster_id: item.messageId,
    member_report_ids: [item.messageId],
    members: [memberSnapshot],
    merged: false,
    dedupe,
    dedupe_decision: dedupe?.decision ?? "new_cluster",
    possible_duplicate_of:
      dedupe?.decision === "possible_duplicate" ? dedupe.target_cluster_id : null,
    possible_duplicate_reason:
      dedupe?.decision === "possible_duplicate" ? dedupe.dedupe_reason : null,
    people_count_note: null,
    cluster_audit_notes: item.cluster_audit ? [item.cluster_audit.audit_notes] : [],
    ...simMeta,
    reviewed_sim_minutes: null,
  };
}

function reportToClusterMembers(report: StoredReport): ClusterMember[] {
  if (report.members.length > 0) {
    const cloned = report.members.map((m) => structuredClone(m));
    if (!report.merged && cloned.length === 1) {
      cloned[0] = {
        ...cloned[0]!,
        verification_status: report.verification_status,
        previous_verification_status: report.previous_verification_status,
        operator_overrides: report.operator_overrides
          ? structuredClone(report.operator_overrides)
          : cloned[0]!.operator_overrides,
      };
    }
    return cloned;
  }
  return [
    {
      id: report.id,
      maskedText: report.maskedText,
      receivedAt: report.receivedAt,
      ai_snapshot: report.ai_snapshot ? structuredClone(report.ai_snapshot) : null,
      extraction: report.extraction ? structuredClone(report.extraction) : null,
      prioritization: report.prioritization
        ? structuredClone(report.prioritization)
        : null,
      audit: report.audit ? structuredClone(report.audit) : null,
      final_urgency: report.final_urgency,
      operator_overrides: report.operator_overrides
        ? structuredClone(report.operator_overrides)
        : null,
      verification_status: report.verification_status,
      previous_verification_status: report.previous_verification_status,
      verification_reasons: [...report.verification_reasons],
      event_log: structuredClone(report.event_log),
      source: report.source,
      fallback_reason: report.fallback_reason,
      promptVersion: report.promptVersion,
      model: report.model,
      piiRedactedCount: report.piiRedactedCount,
      injectionSignals: [...report.injectionSignals],
      report_origin: report.report_origin,
      simulation_id: report.simulation_id,
      simulation_mode: report.simulation_mode,
      simulation_offset_minutes: report.simulation_offset_minutes,
      simulation_fallback_reason: report.simulation_fallback_reason,
      reviewed_sim_minutes: report.reviewed_sim_minutes,
    },
  ];
}

function memberToAggregationInput(
  member: ClusterMember
): ClusterAggregationMember | null {
  const base = member.extraction ?? member.ai_snapshot;
  if (!base) {
    return null;
  }
  const ov = member.operator_overrides;
  const urgency =
    ov?.urgency ??
    member.final_urgency ??
    member.prioritization?.urgency ??
    base.urgency;
  return {
    id: member.id,
    maskedText: member.maskedText,
    receivedAt: member.receivedAt,
    language: base.language,
    location: ov ? ov.location : base.location,
    people_count: ov ? ov.people_count : base.people_count,
    injuries: ov ? ov.injuries : base.injuries,
    injury_detail: ov ? ov.injury_detail : base.injury_detail,
    resources_needed: ov ? ov.resources_needed : base.resources_needed,
    urgency,
    priority_score: member.prioritization?.priority_score ?? 0,
    confidence: base.confidence,
    verification_status: member.verification_status,
  };
}

/**
 * Serializes active (non-rejected, non-failed) clusters for stateless `/api/triage`
 * deduplication requests, using operator-edited locations when available.
 */
export function toExistingClusterSummaries(
  reports: readonly StoredReport[]
): ExistingClusterSummary[] {
  const summaries: ExistingClusterSummary[] = [];
  for (const report of reports) {
    if (report.verification_status === "rejected" || report.error !== null) {
      continue;
    }
    const effective = getEffectiveFields(report);
    if (!effective) {
      continue;
    }
    const parsed = ExistingClusterSummarySchema.safeParse({
      cluster_id: report.cluster_id || report.id,
      primary_report_id: report.id,
      member_report_ids:
        report.member_report_ids.length > 0
          ? report.member_report_ids
          : [report.id],
      primary_masked_text: report.maskedText.slice(0, 350),
      location: effective.location,
      urgency: effective.urgency,
      people_count: effective.people_count,
      injuries: effective.injuries,
      resources_needed: effective.resources_needed,
      confidence: effective.confidence,
      receivedAt: report.receivedAt,
      verification_status: report.verification_status,
    });
    if (parsed.success) {
      summaries.push(parsed.data);
    }
    if (summaries.length >= MAX_EXISTING_CLUSTERS) {
      break;
    }
  }
  return summaries;
}

/**
 * Merges a newly arrived duplicate report into an existing cluster card while
 * enforcing safe aggregation (max people count, highest urgency, union resources,
 * verified+unverified conflict detection, and no-null-location guard).
 */
export function mergeReportsIntoCluster(
  existingCluster: StoredReport,
  incomingReport: StoredReport,
  dedupe?: DeduperOutput | null,
  clusterAudit?: ClusterAuditItem,
  nowIso = incomingReport.receivedAt
): StoredReport | null {
  const combinedMembers = [
    ...reportToClusterMembers(existingCluster),
    ...reportToClusterMembers(incomingReport),
  ];

  const aggInputs: ClusterAggregationMember[] = [];
  for (const m of combinedMembers) {
    const aggInput = memberToAggregationInput(m);
    if (!aggInput || !canAttemptMerge(aggInput.location, aggInput.location).allowed) {
      return null;
    }
    aggInputs.push(aggInput);
  }

  const agg = aggregateClusterMembers(aggInputs);
  const primaryMember =
    combinedMembers.find((m) => m.id === agg.primary_report_id) ??
    combinedMembers[0]!;
  const primaryBase = primaryMember.extraction ?? primaryMember.ai_snapshot;
  if (!primaryBase) {
    return null;
  }

  const mergedExtraction: ExtractorOutput = {
    ...primaryBase,
    location: agg.location,
    people_count: agg.people_count,
    injuries: agg.injuries,
    injury_detail: agg.injury_detail,
    resources_needed: agg.resources_needed,
    urgency: agg.urgency,
  };

  const basePrioritization =
    primaryMember.prioritization ?? existingCluster.prioritization ?? incomingReport.prioritization;
  const mergedPrioritization = basePrioritization
    ? {
        ...basePrioritization,
        urgency: agg.urgency,
        priority_score: agg.priority_score,
      }
    : null;

  const clusterVerifiedBefore =
    existingCluster.verification_status === "confirmed" ||
    existingCluster.verification_status === "edited";
  const incomingUnverified =
    incomingReport.verification_status !== "confirmed" &&
    incomingReport.verification_status !== "edited" &&
    incomingReport.verification_status !== "rejected";
  const verificationConflict =
    agg.verificationOutcomeConflict ||
    (clusterVerifiedBefore && incomingUnverified);

  const verif = needsVerification({
    maskedText: agg.primary_masked_text,
    extraction: mergedExtraction,
    prioritization: mergedPrioritization,
    audit: primaryMember.audit,
    source: mergedExtraction.extraction_mode,
    injectionSignals: Array.from(
      new Set(combinedMembers.flatMap((m) => m.injectionSignals))
    ),
    verificationOutcomeConflict: verificationConflict,
  });

  const combinedReasons = Array.from(
    new Set([
      ...combinedMembers.flatMap((m) => m.verification_reasons),
      ...verif.reasons,
      ...(clusterAudit?.verification_reasons ?? []),
    ])
  );

  let nextStatus: VerificationStatus = existingCluster.verification_status;
  if (
    verificationConflict ||
    agg.hasNeedsVerificationMember ||
    verif.needs ||
    clusterAudit?.needs_human_verification
  ) {
    nextStatus = "needs_verification";
  } else if (
    combinedMembers.every(
      (m) =>
        m.verification_status === "confirmed" ||
        m.verification_status === "edited"
    )
  ) {
    nextStatus = existingCluster.verification_status;
  } else {
    nextStatus = "pending";
  }

  const eventLog: EventLogEntry[] = [
    ...existingCluster.event_log,
    {
      at: nowIso,
      action: "Merged duplicate report",
      detail: `Merged ${combinedMembers.length} reports on location "${agg.location ?? "unknown"}" (${dedupe?.deduper_mode ?? "deterministic"})`,
    },
  ];
  if (clusterAudit && clusterAudit.verdict !== "pass") {
    eventLog.push({
      at: nowIso,
      action: "Cluster auditor adjustment",
      detail: clusterAudit.audit_notes,
    });
  }

  return {
    ...existingCluster,
    cluster_id: existingCluster.cluster_id || existingCluster.id,
    maskedText: agg.primary_masked_text,
    receivedAt: agg.receivedAt,
    ai_snapshot: primaryMember.ai_snapshot
      ? structuredClone(primaryMember.ai_snapshot)
      : existingCluster.ai_snapshot,
    extraction: mergedExtraction,
    prioritization: mergedPrioritization,
    final_urgency: agg.urgency,
    operator_overrides: null,
    verification_status: nextStatus,
    verification_reasons: combinedReasons,
    event_log: eventLog,
    member_report_ids: agg.member_report_ids,
    members: combinedMembers,
    merged: true,
    dedupe: dedupe ?? existingCluster.dedupe,
    dedupe_decision: "merged",
    possible_duplicate_of: null,
    possible_duplicate_reason: null,
    people_count_note: agg.people_count_note,
    cluster_audit_notes: clusterAudit
      ? [...existingCluster.cluster_audit_notes, clusterAudit.audit_notes]
      : existingCluster.cluster_audit_notes,
  };
}

function clusterMemberToStoredReport(
  member: ClusterMember,
  nowIso: string,
  actionTitle = "Operator unmerged",
  actionDetail = "Restored as standalone report from merged cluster"
): StoredReport {
  return {
    id: member.id,
    maskedText: member.maskedText,
    receivedAt: member.receivedAt,
    ai_snapshot: member.ai_snapshot,
    extraction: member.extraction,
    prioritization: member.prioritization,
    audit: member.audit,
    final_urgency: member.final_urgency,
    operator_overrides: member.operator_overrides,
    verification_status: member.verification_status,
    previous_verification_status: member.previous_verification_status,
    verification_reasons: [...member.verification_reasons],
    event_log: [
      ...member.event_log,
      {
        at: nowIso,
        action: actionTitle,
        detail: actionDetail,
      },
    ],
    source: member.source,
    fallback_reason: member.fallback_reason,
    error: null,
    errorCode: null,
    promptVersion: member.promptVersion,
    model: member.model,
    piiRedactedCount: member.piiRedactedCount,
    injectionSignals: [...member.injectionSignals],
    cluster_id: member.id,
    member_report_ids: [member.id],
    members: [member],
    merged: false,
    dedupe: null,
    dedupe_decision: "new_cluster",
    possible_duplicate_of: null,
    possible_duplicate_reason: null,
    people_count_note: null,
    cluster_audit_notes: [],
    report_origin: member.report_origin,
    simulation_id: member.simulation_id,
    simulation_mode: member.simulation_mode,
    simulation_offset_minutes: member.simulation_offset_minutes,
    simulation_fallback_reason: member.simulation_fallback_reason,
    reviewed_sim_minutes: member.reviewed_sim_minutes,
  };
}

/**
 * Unmerges a merged cluster card back into its original individual cards
 * and appends an audit entry to each restored report's event log.
 */
export function unmergeClusterReport(
  reports: readonly StoredReport[],
  clusterId: string,
  nowIso = new Date().toISOString()
): StoredReport[] {
  const idx = reports.findIndex(
    (r) => r.id === clusterId || r.cluster_id === clusterId
  );
  if (idx < 0) {
    return [...reports];
  }
  const target = reports[idx]!;
  if (!target.merged && target.members.length <= 1) {
    return [...reports];
  }

  const members = reportToClusterMembers(target);
  if (members.length <= 1) {
    return [...reports];
  }

  const restored = members.map((member) =>
    clusterMemberToStoredReport(member, nowIso)
  );

  return [
    ...reports.slice(0, idx),
    ...restored,
    ...reports.slice(idx + 1),
  ];
}

export function applyTriageResponseToReportsInternal(
  currentReports: readonly StoredReport[],
  response: TriageResponse,
  now = new Date(),
  simulationMetaByIndex?: readonly (SimulationItemMeta | undefined)[],
  receivedAtByIndex?: readonly (string | undefined)[],
  simulationIdToClusterScenario?: ReadonlyMap<string, string>
): {
  reports: StoredReport[];
  lastRunSummary: LastRunSummary;
  plans: PlannerOutput[];
  plannerSummary: PlannerSummary;
} {
  const baseMs = now.getTime();
  let workingReports = [...currentReports];
  let failed = 0;

  response.results.forEach((item, idx) => {
    const receivedAt =
      receivedAtByIndex?.[idx] ?? new Date(baseMs + idx).toISOString();
    const simMeta = simulationMetaByIndex?.[idx];
    const singleReport = triageItemToStoredReport(item, {
      model: response.model,
      promptVersion: response.promptVersion,
      receivedAt,
      simulation: simMeta,
    });

    if (singleReport.error !== null) {
      failed += 1;
      workingReports = [singleReport, ...workingReports];
      return;
    }

    if (
      !("error" in item) &&
      item.dedupe?.decision === "merged" &&
      item.dedupe.target_cluster_id
    ) {
      let targetId = item.dedupe.target_cluster_id;
      let targetIdx = workingReports.findIndex(
        (r) =>
          (r.cluster_id === targetId || r.id === targetId) &&
          r.verification_status !== "rejected"
      );

      if (targetIdx < 0 && simulationIdToClusterScenario) {
        const mappedScenarioId = simulationIdToClusterScenario.get(targetId);
        if (mappedScenarioId) {
          targetIdx = workingReports.findIndex(
            (r) =>
              r.verification_status !== "rejected" &&
              (r.simulation_id === mappedScenarioId ||
                r.members.some((m) => m.simulation_id === mappedScenarioId))
          );
          if (targetIdx >= 0) {
            targetId =
              workingReports[targetIdx]!.cluster_id ||
              workingReports[targetIdx]!.id;
          }
        }
      }

      if (targetIdx >= 0) {
        const mergedCluster = mergeReportsIntoCluster(
          workingReports[targetIdx]!,
          singleReport,
          targetId === item.dedupe.target_cluster_id
            ? item.dedupe
            : { ...item.dedupe, target_cluster_id: targetId },
          item.cluster_audit,
          receivedAt
        );
        if (mergedCluster) {
          workingReports = [
            ...workingReports.slice(0, targetIdx),
            mergedCluster,
            ...workingReports.slice(targetIdx + 1),
          ];
          return;
        }
        // Null-location member invariant blocked merge; keep separate and require review.
        singleReport.dedupe_decision = "new_cluster";
        singleReport.verification_status = "needs_verification";
        singleReport.verification_reasons = Array.from(
          new Set([
            ...singleReport.verification_reasons,
            "Illegal null-location merge prevented",
          ])
        );
      }
    }

    if (
      !("error" in item) &&
      singleReport.possible_duplicate_of &&
      simulationIdToClusterScenario &&
      !workingReports.some(
        (r) =>
          r.cluster_id === singleReport.possible_duplicate_of ||
          r.id === singleReport.possible_duplicate_of
      )
    ) {
      const mappedScenarioId = simulationIdToClusterScenario.get(
        singleReport.possible_duplicate_of
      );
      if (mappedScenarioId) {
        const match = workingReports.find(
          (r) =>
            r.simulation_id === mappedScenarioId ||
            r.members.some((m) => m.simulation_id === mappedScenarioId)
        );
        if (match) {
          singleReport.possible_duplicate_of = match.cluster_id || match.id;
        }
      }
    }

    workingReports = [singleReport, ...workingReports];
  });

  const lastRunSummary: LastRunSummary = {
    gemini: response.summary.gemini,
    fallback: response.summary.fallback,
    failed,
    fallback_used: response.fallback_used,
    model: response.model,
    promptVersion: response.promptVersion,
    ranAt: now.toISOString(),
    prioritizer_summary: response.prioritizer_summary,
    auditor_summary: response.auditor_summary,
    deduper_summary: response.deduper_summary,
    planner_summary: response.planner_summary,
  };

  return {
    reports: workingReports,
    lastRunSummary,
    plans:
      currentReports.length === 0 && response.plans
        ? response.plans
        : buildDeterministicBatchPlan(reportsToPlannerInputs(workingReports)),
    plannerSummary:
      currentReports.length === 0 && response.planner_summary
        ? response.planner_summary
        : {
            planner_mode: "fallback",
            cluster_count: workingReports.filter(
              (r) => r.verification_status !== "rejected" && r.error === null
            ).length,
            fallback_reason: null,
          },
  };
}

/**
 * Converts active (non-rejected, non-failed) stored cluster cards into
 * sanitized PlannerInput summaries for local or `/api/plan` planning.
 */
export function reportsToPlannerInputs(
  reports: readonly StoredReport[]
): PlannerInput[] {
  const inputs: PlannerInput[] = [];
  for (const report of reports) {
    if (report.verification_status === "rejected" || report.error !== null) {
      continue;
    }
    const effective = getEffectiveFields(report);
    if (!effective) {
      continue;
    }

    const maskedTexts =
      report.members.length > 0
        ? report.members
            .map((m) => m.maskedText.trim().slice(0, 1000))
            .filter((t) => t.length > 0)
        : [report.maskedText.trim().slice(0, 1000)].filter((t) => t.length > 0);

    if (maskedTexts.length === 0) {
      continue;
    }

    const sourceReasons = Array.from(
      new Set([
        ...report.verification_reasons,
        ...(report.source === "fallback" ? ["Rule-based fallback result"] : []),
        ...(report.dedupe_decision === "possible_duplicate"
          ? ["Possible duplicate of another report"]
          : []),
        ...(effective.reason ? [effective.reason] : []),
      ])
    );

    inputs.push({
      clusterId: report.cluster_id || report.id,
      urgency: effective.urgency,
      priority_score: report.prioritization?.priority_score ?? 0,
      location: effective.location,
      people_count: effective.people_count,
      injuries: effective.injuries,
      injury_detail: effective.injury_detail,
      resources_needed: effective.resources_needed,
      source_reasons: sourceReasons,
      maskedTexts,
      verification_status: report.verification_status,
      dedupe_decision: report.dedupe_decision,
      extraction_mode: report.source,
    });

    if (inputs.length >= MAX_PLAN_CLUSTERS) {
      break;
    }
  }
  return inputs;
}

export function applyTriageResponseToReports(
  currentReports: readonly StoredReport[],
  response: TriageResponse,
  now = new Date(),
  simulationMetaByIndex?: readonly (SimulationItemMeta | undefined)[],
  receivedAtByIndex?: readonly (string | undefined)[],
  simulationIdToClusterScenario?: ReadonlyMap<string, string>
): {
  reports: StoredReport[];
  lastRunSummary: LastRunSummary;
  plans: PlannerOutput[];
  plannerSummary: PlannerSummary;
} {
  return applyTriageResponseToReportsInternal(
    currentReports,
    response,
    now,
    simulationMetaByIndex,
    receivedAtByIndex,
    simulationIdToClusterScenario
  );
}

export function triageResponseToBatchResult(
  response: TriageResponse,
  now = new Date()
): {
  reports: StoredReport[];
  lastRunSummary: LastRunSummary;
  plans: PlannerOutput[];
  plannerSummary: PlannerSummary;
} {
  return applyTriageResponseToReports([], response, now);
}

function stampMemberReviewSimMinutes(
  members: readonly ClusterMember[],
  reviewedSimMinutes?: number
): ClusterMember[] {
  if (reviewedSimMinutes === undefined || members.length === 0) {
    return [...members];
  }
  return members.map((m) =>
    m.report_origin === "simulation" && (m.reviewed_sim_minutes ?? null) === null
      ? { ...m, reviewed_sim_minutes: reviewedSimMinutes }
      : m
  );
}

export function confirmReport(
  report: StoredReport,
  nowIso = new Date().toISOString(),
  reviewedSimMinutes?: number
): StoredReport {
  if (report.verification_status === "rejected") {
    return report;
  }
  const nextReviewed =
    reviewedSimMinutes !== undefined &&
    report.report_origin === "simulation" &&
    (report.reviewed_sim_minutes ?? null) === null
      ? reviewedSimMinutes
      : (report.reviewed_sim_minutes ?? null);
  return {
    ...report,
    verification_status: "confirmed",
    reviewed_sim_minutes: nextReviewed,
    members: stampMemberReviewSimMinutes(report.members, reviewedSimMinutes),
    event_log: [
      ...report.event_log,
      {
        at: nowIso,
        action: "Operator confirmed",
        detail: "Report verified by operator",
      },
    ],
  };
}

export function editReport(
  report: StoredReport,
  overrides: OperatorOverrides,
  nowIso = new Date().toISOString(),
  reviewedSimMinutes?: number
): StoredReport {
  const validated = OperatorOverridesSchema.parse(overrides);
  const previous = getEffectiveFields(report);
  const changedFields: string[] = [];

  if (previous) {
    if (previous.location !== validated.location) changedFields.push("location");
    if (previous.people_count !== validated.people_count)
      changedFields.push("people_count");
    if (previous.injuries !== validated.injuries) changedFields.push("injuries");
    if (previous.injury_detail !== validated.injury_detail)
      changedFields.push("injury_detail");
    if (
      JSON.stringify(previous.resources_needed) !==
      JSON.stringify(validated.resources_needed)
    ) {
      changedFields.push("resources");
    }
    if (previous.urgency !== validated.urgency) changedFields.push("urgency");
  }

  const detail =
    changedFields.length > 0
      ? `Edited ${changedFields.join(", ")}`
      : "Saved operator review with no field changes";

  const nextReviewed =
    reviewedSimMinutes !== undefined &&
    report.report_origin === "simulation" &&
    (report.reviewed_sim_minutes ?? null) === null
      ? reviewedSimMinutes
      : (report.reviewed_sim_minutes ?? null);

  const preservedPin =
    validated.operator_pin !== undefined
      ? validated.operator_pin
      : (report.operator_overrides?.operator_pin ?? null);
  const nextOverrides: OperatorOverrides = {
    ...validated,
    operator_pin: preservedPin,
  };

  return {
    ...report,
    // ai_snapshot remains untouched and immutable
    operator_overrides: nextOverrides,
    verification_status: "edited",
    reviewed_sim_minutes: nextReviewed,
    members: stampMemberReviewSimMinutes(report.members, reviewedSimMinutes),
    event_log: [
      ...report.event_log,
      {
        at: nowIso,
        action: "Operator edited",
        detail,
      },
    ],
  };
}

export function setReportOperatorPin(
  report: StoredReport,
  pinInput: { lat: number; lng: number; set_at?: string },
  nowIso = new Date().toISOString()
):
  | { ok: true; report: StoredReport }
  | { ok: false; error: string } {
  if (
    report.error !== null ||
    (report.verification_status !== "confirmed" &&
      report.verification_status !== "edited")
  ) {
    return {
      ok: false,
      error: "Only operator-verified reports can receive a map pin.",
    };
  }

  const effective = getEffectiveFields(report);
  if (!effective || !effective.location || !effective.location.trim()) {
    return {
      ok: false,
      error: "Report must have a verified non-empty location before pinning.",
    };
  }

  const checkedPin = OperatorPinSchema.safeParse({
    lat: pinInput.lat,
    lng: pinInput.lng,
    set_at: pinInput.set_at ?? nowIso,
  });

  if (!checkedPin.success) {
    return {
      ok: false,
      error:
        checkedPin.error.issues[0]?.message ??
        "Pin coordinates failed validation.",
    };
  }

  const baseOverrides = report.operator_overrides ?? {
    location: effective.location,
    people_count: effective.people_count,
    injuries: effective.injuries,
    injury_detail: effective.injury_detail,
    resources_needed: [...effective.resources_needed],
    urgency: effective.urgency,
  };

  const nextOverrides: OperatorOverrides = {
    ...baseOverrides,
    operator_pin: checkedPin.data,
  };

  return {
    ok: true,
    report: {
      ...report,
      // ai_snapshot remains immutable and never updated by pins
      operator_overrides: nextOverrides,
      event_log: [
        ...report.event_log,
        {
          at: nowIso,
          action: "Operator placed map pin",
          detail: `Manual pin at ${checkedPin.data.lat.toFixed(4)}, ${checkedPin.data.lng.toFixed(4)}`,
        },
      ],
    },
  };
}

export function removeReportOperatorPin(
  report: StoredReport,
  nowIso = new Date().toISOString()
): StoredReport {
  if (!report.operator_overrides?.operator_pin) {
    return report;
  }

  return {
    ...report,
    operator_overrides: {
      ...report.operator_overrides,
      operator_pin: null,
    },
    event_log: [
      ...report.event_log,
      {
        at: nowIso,
        action: "Operator removed map pin",
        detail: "Cleared manual coordinates",
      },
    ],
  };
}

export function rejectReport(
  report: StoredReport,
  nowIso = new Date().toISOString(),
  reviewedSimMinutes?: number
): StoredReport {
  if (report.verification_status === "rejected") {
    return report;
  }
  const previousStatus =
    report.verification_status === "pending" ||
    report.verification_status === "needs_verification" ||
    report.verification_status === "confirmed" ||
    report.verification_status === "edited"
      ? report.verification_status
      : "needs_verification";

  const nextReviewed =
    reviewedSimMinutes !== undefined &&
    report.report_origin === "simulation" &&
    (report.reviewed_sim_minutes ?? null) === null
      ? reviewedSimMinutes
      : (report.reviewed_sim_minutes ?? null);

  return {
    ...report,
    verification_status: "rejected",
    previous_verification_status: previousStatus,
    reviewed_sim_minutes: nextReviewed,
    members: stampMemberReviewSimMinutes(report.members, reviewedSimMinutes),
    event_log: [
      ...report.event_log,
      {
        at: nowIso,
        action: "Operator rejected",
        detail: "Excluded from active queue",
      },
    ],
  };
}

export function restoreReport(
  report: StoredReport,
  nowIso = new Date().toISOString()
): StoredReport {
  if (report.verification_status !== "rejected") {
    return report;
  }
  const restoredStatus =
    report.previous_verification_status ?? "needs_verification";

  return {
    ...report,
    verification_status: restoredStatus,
    previous_verification_status: null,
    reviewed_sim_minutes: null,
    members: report.members.map((m) =>
      m.report_origin === "simulation" ? { ...m, reviewed_sim_minutes: null } : m
    ),
    event_log: [
      ...report.event_log,
      {
        at: nowIso,
        action: "Operator restored",
        detail: `Restored to status "${restoredStatus}"`,
      },
    ],
  };
}

/**
 * Removes only simulated reports created by Simulate Night while preserving all
 * real operator reports intact (splitting out any simulated members cleanly if
 * a merged cluster happened to combine operator and simulated entries).
 */
export function clearSimulationReports(
  reports: readonly StoredReport[],
  nowIso = new Date().toISOString()
): StoredReport[] {
  const surviving: StoredReport[] = [];

  for (const report of reports) {
    if (report.members.length === 0) {
      if (report.report_origin !== "simulation") {
        surviving.push(report);
      }
      continue;
    }

    const operatorMembers = report.members.filter(
      (m) => m.report_origin !== "simulation"
    );
    if (operatorMembers.length === 0) {
      continue;
    }

    if (
      operatorMembers.length === report.members.length &&
      report.report_origin !== "simulation"
    ) {
      surviving.push(report);
      continue;
    }

    for (const opMember of operatorMembers) {
      surviving.push(
        clusterMemberToStoredReport(
          opMember,
          nowIso,
          "Cleared simulation",
          "Separated operator report after clearing simulation reports"
        )
      );
    }
  }

  const survivingIds = new Set(
    surviving.flatMap((r) => [r.id, r.cluster_id].filter(Boolean))
  );
  return surviving.map((r) =>
    r.possible_duplicate_of && !survivingIds.has(r.possible_duplicate_of)
      ? {
          ...r,
          dedupe_decision: "new_cluster",
          possible_duplicate_of: null,
          possible_duplicate_reason: null,
        }
      : r
  );
}

export type QueueFilter = "all" | "needs_verification" | "verified" | "rejected";

export interface GroupedReports {
  byUrgency: Record<Urgency, StoredReport[]>;
  failed: StoredReport[];
  rejected: StoredReport[];
  counts: {
    total: number;
    allActive: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
    needs_verification: number;
    merged: number;
    verified: number;
    rejected: number;
    failed: number;
  };
}

function compareReports(a: StoredReport, b: StoredReport): number {
  const scoreA = a.prioritization?.priority_score ?? -1;
  const scoreB = b.prioritization?.priority_score ?? -1;
  if (scoreB !== scoreA) {
    return scoreB - scoreA;
  }
  const effA = getEffectiveFields(a);
  const effB = getEffectiveFields(b);
  const confA = effA?.confidence ?? 0;
  const confB = effB?.confidence ?? 0;
  if (confB !== confA) {
    return confB - confA;
  }
  const timeA = Date.parse(a.receivedAt) || 0;
  const timeB = Date.parse(b.receivedAt) || 0;
  return timeB - timeA;
}

export function groupAndSortReports(
  reports: readonly StoredReport[],
  filter: QueueFilter = "all"
): GroupedReports {
  const byUrgency: Record<Urgency, StoredReport[]> = {
    critical: [],
    high: [],
    medium: [],
    low: [],
  };
  const failed: StoredReport[] = [];
  const rejected: StoredReport[] = [];

  let activeProcessedCount = 0;
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let needsVerificationCount = 0;
  let mergedCount = 0;
  let verifiedCount = 0;

  for (const report of reports) {
    if (report.verification_status === "rejected") {
      rejected.push(report);
      continue;
    }

    const effective = getEffectiveFields(report);
    if (report.error !== null || effective === null) {
      failed.push(report);
      if (report.verification_status === "needs_verification") {
        needsVerificationCount += 1;
      }
      continue;
    }

    activeProcessedCount += 1;
    if (effective.urgency === "critical") criticalCount += 1;
    if (effective.urgency === "high") highCount += 1;
    if (effective.urgency === "medium") mediumCount += 1;
    if (effective.urgency === "low") lowCount += 1;

    if (report.verification_status === "needs_verification") {
      needsVerificationCount += 1;
    }
    if (report.merged || report.member_report_ids.length > 1) {
      mergedCount += 1;
    }
    if (
      report.verification_status === "confirmed" ||
      report.verification_status === "edited"
    ) {
      verifiedCount += 1;
    }

    if (filter === "rejected") {
      continue;
    }
    if (
      filter === "needs_verification" &&
      report.verification_status !== "needs_verification"
    ) {
      continue;
    }
    if (
      filter === "verified" &&
      report.verification_status !== "confirmed" &&
      report.verification_status !== "edited"
    ) {
      continue;
    }

    byUrgency[effective.urgency].push(report);
  }

  byUrgency.critical.sort(compareReports);
  byUrgency.high.sort(compareReports);
  byUrgency.medium.sort(compareReports);
  byUrgency.low.sort(compareReports);
  failed.sort((a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0));
  rejected.sort((a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0));

  return {
    byUrgency,
    failed: filter === "all" ? failed : [],
    rejected,
    counts: {
      total: activeProcessedCount + failed.length,
      allActive: activeProcessedCount + failed.length,
      critical: criticalCount,
      high: highCount,
      medium: mediumCount,
      low: lowCount,
      needs_verification: needsVerificationCount,
      merged: mergedCount,
      verified: verifiedCount,
      rejected: rejected.length,
      failed: failed.length,
    },
  };
}

const FALLBACK_REASON_LABELS: Record<string, string> = {
  GEMINI_503: "AI service overloaded (503)",
  GEMINI_TIMEOUT: "AI request timed out",
  GEMINI_RATE_LIMITED: "AI rate limit reached",
  GLOBAL_QUOTA_SOFT_CAP: "Shared AI call cap reached; rule-based fallback active",
  GEMINI_INVALID_OUTPUT: "Invalid AI output",
  GEMINI_NO_KEY: "API key not configured",
  GEMINI_NETWORK: "Network connection error",
  FORCED: "Forced fallback mode",
};

export function formatFallbackReasonPlain(reason: string | null): string {
  if (!reason) {
    return "Fallback rules applied";
  }
  return FALLBACK_REASON_LABELS[reason] ?? "Fallback rules applied";
}
