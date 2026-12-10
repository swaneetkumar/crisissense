import "server-only";
import type { MessageLlmBudget } from "@/lib/budget";
import { validateAndCleanClusterPlan } from "@/lib/capabilities";
import {
  GeminiError,
  generateStructured,
  mapGeminiErrorToFallbackReason,
} from "@/lib/gemini";
import {
  isResourceSupportedInText,
  runDeterministicGrounder,
} from "@/lib/grounding";
import { logger } from "@/lib/logger";
import { canAttemptMerge } from "@/lib/normalize";
import {
  buildUserPrompt,
  auditorResponseSchema,
  systemPrompt,
} from "@/prompts/auditor.v1";
import {
  AuditorInputSchema,
  AuditorModelOutputSchema,
  AuditorOutputSchema,
  type AuditorInput,
  type AuditorMode,
  type AuditorOutput,
  type AuditorVerdict,
  type ExtractorOutput,
  type HallucinationFlag,
  type PlannerInput,
  type PlannerOutput,
} from "@/schemas/agents";
import type { PlanAuditSummary } from "@/schemas/api";
import type { Resource } from "@/schemas/common";

const NEGATION_CUE_PATTERN =
  /\b(?:no|not|never|nobody|nahi|nahin|nhi|nei|noy|na|without|uninjured)\b/i;

const VERDICT_SEVERITY: Record<AuditorVerdict, number> = {
  pass: 0,
  needs_review: 1,
  fail: 2,
};

export interface AuditReportResult {
  audit: AuditorOutput;
  cleanedExtraction: ExtractorOutput;
}

export interface AuditReportOptions {
  budget?: MessageLlmBudget;
  retryDelayMs?: number;
  forceFallback?: boolean;
}

export async function auditReport(
  input: AuditorInput,
  options: AuditReportOptions = {}
): Promise<AuditReportResult> {
  const validInput = AuditorInputSchema.parse(input);
  const { messageId, maskedText, injectionSignals, extracted, prioritized } =
    validInput;

  // Deterministic grounder ALWAYS runs first and cannot be overridden by LLM.
  const grounder = runDeterministicGrounder({
    maskedText,
    extracted,
    prioritized,
    injectionSignals,
  });

  const survivedDeterministic =
    grounder.hallucination_flags.length === 0 &&
    grounder.quarantined_fields.length === 0;

  const isSemanticCandidate =
    survivedDeterministic &&
    (prioritized.urgency === "critical" ||
      prioritized.urgency === "high" ||
      NEGATION_CUE_PATTERN.test(maskedText));

  const verificationReasons: string[] = [];
  if (grounder.quarantine_details.length > 0) {
    verificationReasons.push("Auditor quarantined ungrounded fields");
  } else if (grounder.hallucination_flags.length > 0) {
    verificationReasons.push("Auditor flagged grounding issue");
  }

  const forcedFallback =
    Boolean(options.forceFallback) ||
    process.env.FORCE_FALLBACK?.trim().toLowerCase() === "true";

  if (!isSemanticCandidate) {
    const audit = AuditorOutputSchema.parse({
      messageId,
      verdict: grounder.verdict,
      hallucination_flags: grounder.hallucination_flags,
      quarantined_fields: grounder.quarantined_fields,
      quarantine_details: grounder.quarantine_details,
      invariant_violations: grounder.invariant_violations,
      needs_human_verification:
        grounder.verdict !== "pass" ||
        grounder.hallucination_flags.length > 0 ||
        grounder.quarantined_fields.length > 0,
      verification_reasons: verificationReasons,
      audit_notes: grounder.audit_notes,
      auditor_mode: "rules_only",
      fallback_reason: null,
    });

    return { audit, cleanedExtraction: grounder.cleanedExtraction };
  }

  if (forcedFallback || (options.budget && !options.budget.consume())) {
    const reason = forcedFallback ? "FORCED" : "BUDGET_EXCEEDED";
    if (extracted.confidence < 0.8) {
      verificationReasons.push("Semantic audit unavailable");
    }
    const audit = AuditorOutputSchema.parse({
      messageId,
      verdict: grounder.verdict,
      hallucination_flags: grounder.hallucination_flags,
      quarantined_fields: grounder.quarantined_fields,
      quarantine_details: grounder.quarantine_details,
      invariant_violations: grounder.invariant_violations,
      needs_human_verification:
        grounder.verdict !== "pass" || verificationReasons.length > 0,
      verification_reasons: verificationReasons,
      audit_notes: `${grounder.audit_notes} (Semantic audit skipped: ${reason})`.slice(
        0,
        600
      ),
      auditor_mode: "rules_only_fallback",
      fallback_reason: reason,
    });

    return { audit, cleanedExtraction: grounder.cleanedExtraction };
  }

  let rawModelOutput: unknown;
  try {
    rawModelOutput = await generateStructured({
      systemPrompt,
      userContent: buildUserPrompt(
        maskedText,
        grounder.cleanedExtraction,
        prioritized
      ),
      responseSchema: auditorResponseSchema,
      retryDelayMs: options.retryDelayMs,
    });
  } catch (err) {
    const fallbackReason =
      err instanceof GeminiError
        ? mapGeminiErrorToFallbackReason(err)
        : "GEMINI_NETWORK";
    logger.warn("auditor_fallback_engaged", {
      messageId,
      fallbackReason,
    });

    if (extracted.confidence < 0.8) {
      verificationReasons.push("Semantic audit unavailable");
    }

    const audit = AuditorOutputSchema.parse({
      messageId,
      verdict: grounder.verdict,
      hallucination_flags: grounder.hallucination_flags,
      quarantined_fields: grounder.quarantined_fields,
      quarantine_details: grounder.quarantine_details,
      invariant_violations: grounder.invariant_violations,
      needs_human_verification:
        grounder.verdict !== "pass" || verificationReasons.length > 0,
      verification_reasons: verificationReasons,
      audit_notes: `${grounder.audit_notes} (Semantic audit fallback: ${fallbackReason})`.slice(
        0,
        600
      ),
      auditor_mode: "rules_only_fallback",
      fallback_reason: fallbackReason,
    });

    return { audit, cleanedExtraction: grounder.cleanedExtraction };
  }

  const parsedModel = AuditorModelOutputSchema.safeParse(rawModelOutput);
  if (!parsedModel.success) {
    logger.warn("auditor_zod_validation_failed", { messageId });
    if (extracted.confidence < 0.8) {
      verificationReasons.push("Semantic audit unavailable");
    }

    const audit = AuditorOutputSchema.parse({
      messageId,
      verdict: grounder.verdict,
      hallucination_flags: grounder.hallucination_flags,
      quarantined_fields: grounder.quarantined_fields,
      quarantine_details: grounder.quarantine_details,
      invariant_violations: grounder.invariant_violations,
      needs_human_verification:
        grounder.verdict !== "pass" || verificationReasons.length > 0,
      verification_reasons: verificationReasons,
      audit_notes: `${grounder.audit_notes} (Semantic audit fallback: GEMINI_INVALID_OUTPUT)`.slice(
        0,
        600
      ),
      auditor_mode: "rules_only_fallback",
      fallback_reason: "GEMINI_INVALID_OUTPUT",
    });

    return { audit, cleanedExtraction: grounder.cleanedExtraction };
  }

  const semantic = parsedModel.data;
  const mergedFlags = Array.from(
    new Set([...grounder.hallucination_flags, ...semantic.additional_flags])
  );
  const escalatedVerdict =
    VERDICT_SEVERITY[semantic.verdict] > VERDICT_SEVERITY[grounder.verdict]
      ? semantic.verdict
      : grounder.verdict;

  if (escalatedVerdict !== "pass" || mergedFlags.length > 0) {
    if (!verificationReasons.includes("Auditor flagged potential issue")) {
      verificationReasons.push("Auditor flagged potential issue");
    }
  }

  const auditorMode: AuditorMode = "gemini_plus_rules";
  const audit = AuditorOutputSchema.parse({
    messageId,
    verdict: escalatedVerdict,
    hallucination_flags: mergedFlags,
    quarantined_fields: grounder.quarantined_fields,
    quarantine_details: grounder.quarantine_details,
    invariant_violations: grounder.invariant_violations,
    needs_human_verification:
      escalatedVerdict !== "pass" || mergedFlags.length > 0,
    verification_reasons: verificationReasons,
    audit_notes: `${grounder.audit_notes} Semantic audit: ${semantic.audit_notes}`.slice(
      0,
      600
    ),
    auditor_mode: auditorMode,
    fallback_reason: null,
  });

  return { audit, cleanedExtraction: grounder.cleanedExtraction };
}

export interface ClusterMemberForAudit {
  messageId: string;
  maskedText: string;
  location: string | null;
  people_count: number | null;
  resources_needed: readonly Resource[];
}

export interface ClusterForAudit {
  cluster_id: string;
  location: string | null;
  people_count: number | null;
  resources_needed: readonly Resource[];
  members: readonly ClusterMemberForAudit[];
}

export interface NullLocationMergeCheckResult {
  valid: boolean;
  flag: "ILLEGAL_NULL_LOCATION_MERGE" | null;
  offendingMemberIds: string[];
  reason: string | null;
}

export interface ClusterAuditResult {
  valid: boolean;
  split_required: boolean;
  verdict: AuditorVerdict;
  hallucination_flags: HallucinationFlag[];
  repaired_people_count: number | null;
  repaired_resources_needed: Resource[];
  needs_human_verification: boolean;
  verification_reasons: string[];
  audit_notes: string;
}

/**
 * Deterministic invariant check ensuring no merged cluster contains any
 * member with missing/null/placeholder/too-short location.
 */
export function assertNoNullLocationMerge(
  cluster: ClusterForAudit
): NullLocationMergeCheckResult {
  if (cluster.members.length <= 1) {
    return {
      valid: true,
      flag: null,
      offendingMemberIds: [],
      reason: null,
    };
  }

  const offendingMemberIds = cluster.members
    .filter((m) => !canAttemptMerge(m.location, m.location).allowed)
    .map((m) => m.messageId);

  if (offendingMemberIds.length > 0) {
    return {
      valid: false,
      flag: "ILLEGAL_NULL_LOCATION_MERGE",
      offendingMemberIds,
      reason:
        "Merged cluster contained a member without valid location evidence and was automatically split.",
    };
  }

  return {
    valid: true,
    flag: null,
    offendingMemberIds: [],
    reason: null,
  };
}

/**
 * Runs cluster-level Auditor checks:
 * 1) assertNoNullLocationMerge
 * 2) Re-grounding of cluster people_count (must equal a stated member count, never summed)
 * 3) Re-grounding of cluster resources_needed (must exist and be grounded in at least one member)
 */
export function auditCluster(cluster: ClusterForAudit): ClusterAuditResult {
  const nullLocCheck = assertNoNullLocationMerge(cluster);
  if (!nullLocCheck.valid) {
    return {
      valid: false,
      split_required: true,
      verdict: "fail",
      hallucination_flags: ["ILLEGAL_NULL_LOCATION_MERGE"],
      repaired_people_count: cluster.people_count,
      repaired_resources_needed: [...cluster.resources_needed],
      needs_human_verification: true,
      verification_reasons: ["Illegal null-location merge automatically split"],
      audit_notes:
        nullLocCheck.reason ??
        "Merged cluster failed no-null-location invariant check.",
    };
  }

  const flags: HallucinationFlag[] = [];
  const reasons: string[] = [];
  const notes: string[] = [];

  let repairedPeopleCount = cluster.people_count;
  if (cluster.people_count !== null) {
    const matchesAMember = cluster.members.some(
      (m) => m.people_count === cluster.people_count
    );
    if (!matchesAMember) {
      flags.push("HALLUCINATED_PEOPLE_COUNT");
      reasons.push("Cluster people count adjusted to stated member maximum");
      const statedCounts = cluster.members
        .map((m) => m.people_count)
        .filter((v): v is number => v !== null);
      repairedPeopleCount =
        statedCounts.length > 0 ? Math.max(...statedCounts) : null;
      notes.push(
        `Cluster people_count ${cluster.people_count} was not stated by any single member and was reset to ${String(repairedPeopleCount)}.`
      );
    }
  }

  const repairedResources: Resource[] = [];
  const removedResources: Resource[] = [];
  for (const res of cluster.resources_needed) {
    const groundedInMember = cluster.members.some(
      (m) =>
        m.resources_needed.includes(res) &&
        isResourceSupportedInText(res, m.maskedText)
    );
    if (groundedInMember) {
      repairedResources.push(res);
    } else {
      removedResources.push(res);
    }
  }

  if (removedResources.length > 0) {
    flags.push("UNGROUNDED_RESOURCE");
    reasons.push("Cluster ungrounded resource removed");
    notes.push(
      `Removed ungrounded cluster resources: ${removedResources.join(", ")}.`
    );
  }

  const verdict: AuditorVerdict =
    flags.length > 0 ? "needs_review" : "pass";

  return {
    valid: flags.length === 0,
    split_required: false,
    verdict,
    hallucination_flags: flags,
    repaired_people_count: repairedPeopleCount,
    repaired_resources_needed: repairedResources,
    needs_human_verification: flags.length > 0,
    verification_reasons: reasons,
    audit_notes:
      notes.length > 0
        ? notes.join(" ").slice(0, 600)
        : "Cluster fields verified against member reports.",
  };
}

export interface AuditedBatchPlanResult {
  auditedPlans: PlannerOutput[];
  plan_audit: PlanAuditSummary;
}

/**
 * Final deterministic audit of the Planner output:
 * - Drops any plan belonging to a rejected cluster
 * - Enforces suggestion_only: true
 * - Re-validates supported teams, life-safety ordering, units, and verify-first blockers
 */
export function auditPlan(
  inputs: readonly PlannerInput[],
  plans: readonly PlannerOutput[]
): AuditedBatchPlanResult {
  const inputById = new Map(inputs.map((inp) => [inp.clusterId, inp]));
  const violations: string[] = [];
  let droppedTeams = 0;
  let droppedUnits = 0;
  const auditedPlans: PlannerOutput[] = [];

  for (const plan of plans) {
    const input = inputById.get(plan.clusterId);
    if (!input) {
      violations.push(`Removed plan for unknown cluster ${plan.clusterId}`);
      continue;
    }
    if (input.verification_status === "rejected") {
      violations.push(`Removed plan for rejected cluster ${plan.clusterId}`);
      continue;
    }

    const cleaned = validateAndCleanClusterPlan(
      input,
      {
        clusterId: plan.clusterId,
        suggested_teams: plan.suggested_teams.map((t) => ({
          resource_category: t.resource_category,
          team_name: t.team_name,
          suggested_units: t.suggested_units,
          rationale: t.rationale,
        })),
        operator_checklist: plan.operator_checklist,
      },
      plan.planner_mode,
      plan.fallback_reason
    );

    if (cleaned.droppedTeamsCount > 0) {
      droppedTeams += cleaned.droppedTeamsCount;
      violations.push(
        `Dropped ${cleaned.droppedTeamsCount} unsupported team(s) on cluster ${plan.clusterId}`
      );
    }
    if (cleaned.droppedUnitsCount > 0) {
      droppedUnits += cleaned.droppedUnitsCount;
      violations.push(
        `Dropped ${cleaned.droppedUnitsCount} ungrounded unit count(s) on cluster ${plan.clusterId}`
      );
    }

    auditedPlans.push(cleaned.plan);
  }

  return {
    auditedPlans,
    plan_audit: {
      passed: violations.length === 0,
      dropped_teams: droppedTeams,
      dropped_units: droppedUnits,
      violations,
    },
  };
}
