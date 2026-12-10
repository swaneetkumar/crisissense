import { z } from "zod";
import {
  AuditorOutputSchema,
  DeduperOutputSchema,
  ExistingClusterSummarySchema,
  ExtractorOutputSchema,
  HallucinationFlagEnum,
  PlannerInputSchema,
  PlannerModeEnum,
  PlannerOutputSchema,
  PrioritizerOutputSchema,
} from "@/schemas/agents";
import { UrgencyEnum } from "@/schemas/common";

export const MAX_BATCH_MESSAGES = 25;
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_REQUEST_BYTES = 65_536;
export const MAX_EXISTING_CLUSTERS = 100;
export const MAX_PLAN_CLUSTERS = 50;

export const TriageRequestSchema = z
  .object({
    messages: z
      .array(
        z
          .string()
          .trim()
          .min(1, "Message cannot be empty")
          .max(
            MAX_MESSAGE_LENGTH,
            `Message must be at most ${MAX_MESSAGE_LENGTH} characters`
          )
      )
      .min(1, "At least one message is required")
      .max(
        MAX_BATCH_MESSAGES,
        `At most ${MAX_BATCH_MESSAGES} messages are allowed per request`
      ),
    existing_clusters: z
      .array(ExistingClusterSummarySchema)
      .max(
        MAX_EXISTING_CLUSTERS,
        `At most ${MAX_EXISTING_CLUSTERS} existing clusters are allowed per request`
      )
      .optional()
      .default([]),
  })
  .strict();
export type TriageRequest = z.infer<typeof TriageRequestSchema>;

export const ClusterAuditItemSchema = z.object({
  verdict: z.enum(["pass", "needs_review", "fail"]),
  hallucination_flags: z.array(HallucinationFlagEnum),
  needs_human_verification: z.boolean(),
  verification_reasons: z.array(z.string()),
  audit_notes: z.string(),
});
export type ClusterAuditItem = z.infer<typeof ClusterAuditItemSchema>;

export const TriageSuccessItemSchema = z.object({
  messageId: z.string().uuid(),
  maskedText: z.string(),
  piiRedactedCount: z.number().int().nonnegative(),
  injectionSignals: z.array(z.string()),
  extraction: ExtractorOutputSchema,
  raw_extraction: ExtractorOutputSchema.optional(),
  prioritization: PrioritizerOutputSchema.optional(),
  audit: AuditorOutputSchema.optional(),
  dedupe: DeduperOutputSchema.optional(),
  cluster_audit: ClusterAuditItemSchema.optional(),
  final_urgency: UrgencyEnum.optional(),
});
export type TriageSuccessItem = z.infer<typeof TriageSuccessItemSchema>;

export const TriageErrorItemSchema = z.object({
  messageId: z.string().uuid(),
  maskedText: z.string(),
  piiRedactedCount: z.number().int().nonnegative(),
  injectionSignals: z.array(z.string()),
  error: z.literal("EXTRACTION_FAILED"),
  errorCode: z.string().optional(),
});
export type TriageErrorItem = z.infer<typeof TriageErrorItemSchema>;

export const TriageResultItemSchema = z.union([
  TriageSuccessItemSchema,
  TriageErrorItemSchema,
]);
export type TriageResultItem = z.infer<typeof TriageResultItemSchema>;

export const TriageSummarySchema = z.object({
  gemini: z.number().int().nonnegative(),
  fallback: z.number().int().nonnegative(),
});
export type TriageSummary = z.infer<typeof TriageSummarySchema>;

export const AuditorSummarySchema = z.object({
  gemini_plus_rules: z.number().int().nonnegative(),
  rules_only: z.number().int().nonnegative(),
  rules_only_fallback: z.number().int().nonnegative(),
});
export type AuditorSummary = z.infer<typeof AuditorSummarySchema>;

export const DeduperSummarySchema = z.object({
  deterministic: z.number().int().nonnegative(),
  gemini: z.number().int().nonnegative(),
  fallback: z.number().int().nonnegative(),
});
export type DeduperSummary = z.infer<typeof DeduperSummarySchema>;

export const PlannerSummarySchema = z.object({
  planner_mode: PlannerModeEnum,
  cluster_count: z.number().int().nonnegative(),
  fallback_reason: z.string().nullable(),
});
export type PlannerSummary = z.infer<typeof PlannerSummarySchema>;

export const PlanAuditSummarySchema = z.object({
  passed: z.boolean(),
  dropped_teams: z.number().int().nonnegative(),
  dropped_units: z.number().int().nonnegative(),
  violations: z.array(z.string()),
});
export type PlanAuditSummary = z.infer<typeof PlanAuditSummarySchema>;

export const PlanRequestSchema = z
  .object({
    clusters: z
      .array(PlannerInputSchema)
      .max(
        MAX_PLAN_CLUSTERS,
        `At most ${MAX_PLAN_CLUSTERS} clusters are allowed per plan request`
      ),
  })
  .strict();
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export const PlanResponseSchema = z.object({
  plans: z.array(PlannerOutputSchema),
  planner_mode: PlannerModeEnum,
  fallback_reason: z.string().nullable(),
  model: z.string(),
  plan_audit: PlanAuditSummarySchema.optional(),
});
export type PlanResponse = z.infer<typeof PlanResponseSchema>;

export const TriageResponseSchema = z.object({
  results: z.array(TriageResultItemSchema),
  promptVersion: z.string(),
  model: z.string(),
  fallback_used: z.boolean(),
  summary: TriageSummarySchema,
  prioritizer_summary: TriageSummarySchema.optional(),
  auditor_summary: AuditorSummarySchema.optional(),
  deduper_summary: DeduperSummarySchema.optional(),
  plans: z.array(PlannerOutputSchema).optional(),
  planner_summary: PlannerSummarySchema.optional(),
  plan_audit: PlanAuditSummarySchema.optional(),
});
export type TriageResponse = z.infer<typeof TriageResponseSchema>;
