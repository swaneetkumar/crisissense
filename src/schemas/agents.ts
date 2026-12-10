import { z } from "zod";
import {
  LanguageEnum,
  ResourceEnum,
  UrgencyEnum,
  VerificationStatusEnum,
} from "@/schemas/common";

const NULL_SENTINELS = new Set(["", "unknown", "n/a", "na", "null", "none"]);

/**
 * Converts empty strings and common placeholder strings ("unknown", "N/A",
 * "null", "none") into `null` for nullable model-output fields.
 */
export function normalizeNullSentinel(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (NULL_SENTINELS.has(trimmed.toLowerCase())) {
      return null;
    }
    return trimmed;
  }
  return value;
}

const NullableStringSchema = z.preprocess(
  normalizeNullSentinel,
  z.string().min(1).nullable()
);

const NullablePositiveIntSchema = z.preprocess(
  normalizeNullSentinel,
  z.number().int().positive().nullable()
);

const NullableBooleanSchema = z.preprocess(
  normalizeNullSentinel,
  z.boolean().nullable()
);

export const EvidenceFieldEnum = z.enum([
  "location",
  "people_count",
  "injuries",
  "resources_needed",
  "urgency",
]);

export const EvidenceQuoteSchema = z.object({
  field: EvidenceFieldEnum,
  quote: z.string().trim().min(1),
});
export type EvidenceQuote = z.infer<typeof EvidenceQuoteSchema>;

export const ExtractionModeEnum = z.enum(["gemini", "fallback"]);
export type ExtractionMode = z.infer<typeof ExtractionModeEnum>;

export const ExtractorInputSchema = z.object({
  messageId: z.string().uuid(),
  maskedText: z.string().min(1).max(1000),
  receivedAt: z.string().datetime(),
  piiRedactedCount: z.number().int().nonnegative(),
  injectionSignals: z.array(z.string()),
});
export type ExtractorInput = z.infer<typeof ExtractorInputSchema>;

/**
 * Raw structured payload expected back from the LLM before the agent attaches
 * server-owned metadata (`messageId`, `extraction_mode`, `fallback_reason`).
 */
export const ExtractorModelOutputSchema = z.object({
  language: LanguageEnum,
  location: NullableStringSchema,
  people_count: NullablePositiveIntSchema,
  injuries: NullableBooleanSchema,
  injury_detail: NullableStringSchema,
  resources_needed: z.array(ResourceEnum),
  urgency: UrgencyEnum,
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(400),
  evidence_quotes: z.array(EvidenceQuoteSchema),
});
export type ExtractorModelOutput = z.infer<typeof ExtractorModelOutputSchema>;

export const ExtractorOutputSchema = ExtractorModelOutputSchema.extend({
  messageId: z.string().uuid(),
  extraction_mode: ExtractionModeEnum,
  fallback_reason: NullableStringSchema,
});
export type ExtractorOutput = z.infer<typeof ExtractorOutputSchema>;

export const PrioritizerModeEnum = z.enum(["gemini", "fallback"]);
export type PrioritizerMode = z.infer<typeof PrioritizerModeEnum>;

export const PrioritizerInputSchema = z.object({
  extracted: ExtractorOutputSchema,
  maskedText: z.string().min(1).max(1000),
  receivedAt: z.string().datetime(),
  injectionSignals: z.array(z.string()),
});
export type PrioritizerInput = z.infer<typeof PrioritizerInputSchema>;

export const PrioritizerModelOutputSchema = z.object({
  urgency: UrgencyEnum,
  priority_score: z.number().int().min(0).max(100),
  priority_factors: z.array(z.string().trim().min(1)),
  priority_reason: z.string().trim().min(1).max(400),
  suspected_prank_or_injection: z.boolean(),
});
export type PrioritizerModelOutput = z.infer<typeof PrioritizerModelOutputSchema>;

export const PrioritizerOutputSchema = PrioritizerModelOutputSchema.extend({
  messageId: z.string().uuid(),
  prioritizer_mode: PrioritizerModeEnum,
  fallback_reason: NullableStringSchema,
  disagreement_flagged: z.boolean().default(false),
});
export type PrioritizerOutput = z.infer<typeof PrioritizerOutputSchema>;

export const HallucinationFlagEnum = z.enum([
  "HALLUCINATED_LOCATION",
  "HALLUCINATED_PEOPLE_COUNT",
  "HALLUCINATED_INJURY",
  "UNGROUNDED_RESOURCE",
  "UNGROUNDED_REASON",
  "ILLEGAL_NULL_LOCATION_MERGE",
  "PII_RESIDUE",
  "INJECTION_CONTAMINATION",
]);
export type HallucinationFlag = z.infer<typeof HallucinationFlagEnum>;

export const QuarantinedFieldEnum = z.enum([
  "location",
  "people_count",
  "injuries",
  "resources_needed",
]);
export type QuarantinedField = z.infer<typeof QuarantinedFieldEnum>;

export const QuarantineDetailSchema = z.object({
  field: QuarantinedFieldEnum,
  removed_value: z.string(),
  reason: z.string(),
});
export type QuarantineDetail = z.infer<typeof QuarantineDetailSchema>;

export const AuditorVerdictEnum = z.enum(["pass", "needs_review", "fail"]);
export type AuditorVerdict = z.infer<typeof AuditorVerdictEnum>;

export const AuditorModeEnum = z.enum([
  "gemini_plus_rules",
  "rules_only",
  "rules_only_fallback",
]);
export type AuditorMode = z.infer<typeof AuditorModeEnum>;

export const AuditorInputSchema = z.object({
  messageId: z.string().uuid(),
  maskedText: z.string().min(1).max(1000),
  injectionSignals: z.array(z.string()),
  extracted: ExtractorOutputSchema,
  prioritized: PrioritizerOutputSchema,
});
export type AuditorInput = z.infer<typeof AuditorInputSchema>;

export const AuditorModelOutputSchema = z.object({
  verdict: AuditorVerdictEnum,
  additional_flags: z.array(HallucinationFlagEnum),
  audit_notes: z.string().trim().min(1).max(400),
});
export type AuditorModelOutput = z.infer<typeof AuditorModelOutputSchema>;

export const AuditorOutputSchema = z.object({
  messageId: z.string().uuid(),
  verdict: AuditorVerdictEnum,
  hallucination_flags: z.array(HallucinationFlagEnum),
  quarantined_fields: z.array(QuarantinedFieldEnum),
  quarantine_details: z.array(QuarantineDetailSchema),
  invariant_violations: z.array(z.string()),
  needs_human_verification: z.boolean(),
  verification_reasons: z.array(z.string()),
  audit_notes: z.string().trim().min(1).max(600),
  auditor_mode: AuditorModeEnum,
  fallback_reason: NullableStringSchema,
});
export type AuditorOutput = z.infer<typeof AuditorOutputSchema>;

export const ExistingClusterSummarySchema = z
  .object({
    cluster_id: z.string().min(1),
    primary_report_id: z.string().min(1),
    member_report_ids: z.array(z.string().min(1)).min(1),
    primary_masked_text: z.string().min(1).max(1000),
    location: NullableStringSchema,
    urgency: UrgencyEnum,
    people_count: NullablePositiveIntSchema,
    injuries: NullableBooleanSchema,
    resources_needed: z.array(ResourceEnum),
    confidence: z.number().min(0).max(1),
    receivedAt: z.string().datetime(),
    verification_status: VerificationStatusEnum,
  })
  .strict();
export type ExistingClusterSummary = z.infer<
  typeof ExistingClusterSummarySchema
>;

export const DedupeDecisionEnum = z.enum([
  "new_cluster",
  "merged",
  "possible_duplicate",
]);
export type DedupeDecision = z.infer<typeof DedupeDecisionEnum>;

export const DeduperModeEnum = z.enum(["deterministic", "gemini", "fallback"]);
export type DeduperMode = z.infer<typeof DeduperModeEnum>;

export const DeduperCandidateSchema = z.object({
  messageId: z.string().uuid(),
  maskedText: z.string().min(1).max(1000),
  receivedAt: z.string().datetime(),
  location: NullableStringSchema,
  urgency: UrgencyEnum,
  people_count: NullablePositiveIntSchema,
  injuries: NullableBooleanSchema,
  resources_needed: z.array(ResourceEnum),
  confidence: z.number().min(0).max(1),
  verification_status: VerificationStatusEnum.optional().default("pending"),
});
export type DeduperCandidate = z.infer<typeof DeduperCandidateSchema>;

export const DeduperInputSchema = z.object({
  candidate: DeduperCandidateSchema,
  existing_clusters: z.array(ExistingClusterSummarySchema).max(100),
});
export type DeduperInput = z.infer<typeof DeduperInputSchema>;

export const DeduperModelOutputSchema = z.object({
  same_incident: z.boolean(),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(300),
});
export type DeduperModelOutput = z.infer<typeof DeduperModelOutputSchema>;

export const DeduperOutputSchema = z.object({
  messageId: z.string().uuid(),
  decision: DedupeDecisionEnum,
  target_cluster_id: z.string().min(1).nullable(),
  matched_on_location: NullableStringSchema,
  similarity_score: z.number().min(0).max(1),
  location_similarity: z.number().min(0).max(1),
  merge_blocked_reason: NullableStringSchema,
  dedupe_reason: z.string().trim().min(1).max(400),
  deduper_mode: DeduperModeEnum,
  fallback_reason: NullableStringSchema,
});
export type DeduperOutput = z.infer<typeof DeduperOutputSchema>;

export const PlannerResourceCategoryEnum = z.enum([
  "medical",
  "water_rescue",
  "rescue_team",
  "shelter",
  "relief_supplies",
  "assessment",
]);
export type PlannerResourceCategory = z.infer<
  typeof PlannerResourceCategoryEnum
>;

export const PlannerModeEnum = z.enum(["gemini", "fallback"]);
export type PlannerMode = z.infer<typeof PlannerModeEnum>;

export const PlannerInputSchema = z
  .object({
    clusterId: z.string().min(1),
    urgency: UrgencyEnum,
    priority_score: z.number().int().min(0).max(100),
    location: NullableStringSchema,
    people_count: NullablePositiveIntSchema,
    injuries: NullableBooleanSchema,
    injury_detail: NullableStringSchema,
    resources_needed: z.array(ResourceEnum),
    source_reasons: z.array(z.string()),
    maskedTexts: z.array(z.string().min(1).max(1000)).min(1),
    verification_status: VerificationStatusEnum,
    dedupe_decision: DedupeDecisionEnum.nullable().optional(),
    extraction_mode: ExtractionModeEnum.nullable().optional(),
  })
  .strict();
export type PlannerInput = z.infer<typeof PlannerInputSchema>;

export const SuggestedTeamSchema = z.object({
  priority_order: z.number().int().positive(),
  team_name: z.string().trim().min(1).max(120),
  resource_category: PlannerResourceCategoryEnum,
  suggested_units: NullableStringSchema,
  rationale: z.string().trim().min(1).max(400),
});
export type SuggestedTeam = z.infer<typeof SuggestedTeamSchema>;

export const PlannerModelClusterOutputSchema = z.object({
  clusterId: z.string().min(1),
  suggested_teams: z.array(
    z.object({
      resource_category: PlannerResourceCategoryEnum,
      team_name: z.string().trim().min(1).max(120).optional(),
      suggested_units: NullableStringSchema.optional(),
      rationale: z.string().trim().min(1).max(400),
    })
  ),
  operator_checklist: z.array(z.string().trim().min(1).max(200)).max(5),
});
export type PlannerModelClusterOutput = z.infer<
  typeof PlannerModelClusterOutputSchema
>;

export const PlannerModelBatchOutputSchema = z.object({
  plans: z.array(PlannerModelClusterOutputSchema),
});
export type PlannerModelBatchOutput = z.infer<
  typeof PlannerModelBatchOutputSchema
>;

export const PlannerOutputSchema = z.object({
  clusterId: z.string().min(1),
  suggestion_only: z.literal(true),
  suggested_teams: z.array(SuggestedTeamSchema),
  operator_checklist: z.array(z.string().trim().min(1).max(200)).max(5),
  requires_verification_first: z.boolean(),
  verification_blockers: z.array(z.string()),
  planner_mode: PlannerModeEnum,
  fallback_reason: NullableStringSchema,
});
export type PlannerOutput = z.infer<typeof PlannerOutputSchema>;
