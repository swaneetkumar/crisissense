import "server-only";
import {
  auditCluster,
  auditPlan,
  auditReport,
  type ClusterMemberForAudit,
} from "@/agents/auditor";
import { dedupeCandidate } from "@/agents/deduper";
import { extractMessage } from "@/agents/extractor";
import { generateResponsePlan } from "@/agents/planner";
import {
  prioritizeMessage,
  recomputePriorityAfterQuarantine,
} from "@/agents/prioritizer";
import { createMessageLlmBudget } from "@/lib/budget";
import {
  aggregateClusterMembers,
  type ClusterAggregationMember,
} from "@/lib/cluster";
import { needsVerification } from "@/lib/verification";
import type {
  AuditorOutput,
  DedupeDecision,
  DeduperOutput,
  ExistingClusterSummary,
  ExtractionMode,
  ExtractorInput,
  ExtractorOutput,
  PlannerInput,
  PlannerOutput,
  PrioritizerOutput,
} from "@/schemas/agents";
import type {
  ClusterAuditItem,
  PlanAuditSummary,
  PlannerSummary,
} from "@/schemas/api";
import type { Urgency } from "@/schemas/common";

export interface TriagePipelineResult {
  rawExtraction: ExtractorOutput;
  extraction: ExtractorOutput;
  prioritization: PrioritizerOutput;
  audit: AuditorOutput;
  finalUrgency: Urgency;
}

export interface BatchPipelineItem extends TriagePipelineResult {
  messageId: string;
  maskedText: string;
  receivedAt: string;
  injectionSignals: string[];
  dedupe: DeduperOutput;
  clusterAudit?: ClusterAuditItem;
}

export interface RunPipelineOptions {
  retryDelayMs?: number;
  forceFallback?: boolean;
}

/**
 * Runs the per-message extraction, prioritization, and per-report audit stage
 * while enforcing a max-2 Gemini call budget across Prioritizer and Auditor.
 */
export async function runTriagePipelineForMessage(
  input: ExtractorInput,
  options: RunPipelineOptions = {}
): Promise<TriagePipelineResult> {
  const rawExtraction = await extractMessage(input, {
    retryDelayMs: options.retryDelayMs,
    forceFallback: options.forceFallback,
  });

  const budget = createMessageLlmBudget(2);

  let prioritization = await prioritizeMessage(
    {
      extracted: rawExtraction,
      maskedText: input.maskedText,
      receivedAt: input.receivedAt,
      injectionSignals: input.injectionSignals,
    },
    {
      budget,
      retryDelayMs: options.retryDelayMs,
      forceFallback: options.forceFallback,
    }
  );

  const { audit, cleanedExtraction } = await auditReport(
    {
      messageId: input.messageId,
      maskedText: input.maskedText,
      injectionSignals: input.injectionSignals,
      extracted: rawExtraction,
      prioritized: prioritization,
    },
    {
      budget,
      retryDelayMs: options.retryDelayMs,
      forceFallback: options.forceFallback,
    }
  );

  if (audit.quarantined_fields.length > 0) {
    prioritization = recomputePriorityAfterQuarantine(
      cleanedExtraction,
      input.injectionSignals,
      input.maskedText,
      prioritization
    );
  }

  return {
    rawExtraction,
    extraction: cleanedExtraction,
    prioritization,
    audit,
    finalUrgency: prioritization.urgency,
  };
}

interface WorkingClusterState {
  summary: ExistingClusterSummary;
  aggregationMembers: ClusterAggregationMember[];
  auditMembers: ClusterMemberForAudit[];
  sourceReasons: string[];
  dedupeDecision: DedupeDecision | null;
  extractionMode: ExtractionMode | null;
}

export interface BatchDedupeAndPlanResult {
  items: Array<BatchPipelineItem | null>;
  plans: PlannerOutput[];
  plannerInputs: PlannerInput[];
  plannerSummary: PlannerSummary;
  planAudit: PlanAuditSummary;
}

function toWorkingCluster(
  summary: ExistingClusterSummary
): WorkingClusterState {
  const inferredReasons: string[] = [];
  if (!summary.location) {
    inferredReasons.push("Location missing");
  }
  return {
    summary,
    aggregationMembers: [
      {
        id: summary.primary_report_id,
        maskedText: summary.primary_masked_text,
        receivedAt: summary.receivedAt,
        language: "unknown",
        location: summary.location,
        people_count: summary.people_count,
        injuries: summary.injuries,
        injury_detail: null,
        resources_needed: summary.resources_needed,
        urgency: summary.urgency,
        priority_score:
          summary.urgency === "critical"
            ? 75
            : summary.urgency === "high"
              ? 50
              : summary.urgency === "medium"
                ? 25
                : 0,
        confidence: summary.confidence,
        verification_status: summary.verification_status,
      },
    ],
    auditMembers: [
      {
        messageId: summary.primary_report_id,
        maskedText: summary.primary_masked_text,
        location: summary.location,
        people_count: summary.people_count,
        resources_needed: summary.resources_needed,
      },
    ],
    sourceReasons: inferredReasons,
    dedupeDecision: null,
    extractionMode: null,
  };
}

/**
 * Runs Phase 7 Deduper + cluster-level Auditor checks sequentially across the
 * ordered batch, then generates and audits the suggestion-only Planner plan
 * for all active clusters.
 */
export async function runDedupeAndClusterAuditForBatch(
  orderedEntries: ReadonlyArray<{
    messageId: string;
    maskedText: string;
    receivedAt: string;
    injectionSignals: string[];
    pipelineResult: TriagePipelineResult | null;
  }>,
  existingClusters: readonly ExistingClusterSummary[],
  options: RunPipelineOptions = {}
): Promise<BatchDedupeAndPlanResult> {
  const workingPool: WorkingClusterState[] = existingClusters
    .filter((c) => c.verification_status !== "rejected")
    .map(toWorkingCluster);

  const outputs: Array<BatchPipelineItem | null> = [];

  for (const entry of orderedEntries) {
    const pr = entry.pipelineResult;
    if (!pr) {
      outputs.push(null);
      continue;
    }

    const preDedupeVerif = needsVerification({
      maskedText: entry.maskedText,
      extraction: pr.extraction,
      prioritization: pr.prioritization,
      audit: pr.audit,
      source: pr.extraction.extraction_mode,
      injectionSignals: entry.injectionSignals,
    });
    const preCandidateStatus = preDedupeVerif.needs
      ? "needs_verification"
      : "pending";

    let dedupe = await dedupeCandidate(
      {
        candidate: {
          messageId: entry.messageId,
          maskedText: entry.maskedText,
          receivedAt: entry.receivedAt,
          location: pr.extraction.location,
          urgency: pr.finalUrgency,
          people_count: pr.extraction.people_count,
          injuries: pr.extraction.injuries,
          resources_needed: pr.extraction.resources_needed,
          confidence: pr.extraction.confidence,
          verification_status: preCandidateStatus,
        },
        existing_clusters: workingPool.map((w) => w.summary),
      },
      {
        retryDelayMs: options.retryDelayMs,
        forceFallback: options.forceFallback,
      }
    );

    const postDedupeVerif = needsVerification({
      maskedText: entry.maskedText,
      extraction: pr.extraction,
      prioritization: pr.prioritization,
      audit: pr.audit,
      dedupe,
      source: pr.extraction.extraction_mode,
      injectionSignals: entry.injectionSignals,
    });
    const candidateStatus = postDedupeVerif.needs
      ? "needs_verification"
      : "pending";

    const newAggMember: ClusterAggregationMember = {
      id: entry.messageId,
      maskedText: entry.maskedText,
      receivedAt: entry.receivedAt,
      language: pr.extraction.language,
      location: pr.extraction.location,
      people_count: pr.extraction.people_count,
      injuries: pr.extraction.injuries,
      injury_detail: pr.extraction.injury_detail,
      resources_needed: pr.extraction.resources_needed,
      urgency: pr.finalUrgency,
      priority_score: pr.prioritization.priority_score,
      confidence: pr.extraction.confidence,
      verification_status: candidateStatus,
    };
    const newAuditMember: ClusterMemberForAudit = {
      messageId: entry.messageId,
      maskedText: entry.maskedText,
      location: pr.extraction.location,
      people_count: pr.extraction.people_count,
      resources_needed: pr.extraction.resources_needed,
    };

    let clusterAuditItem: ClusterAuditItem | undefined;

    if (dedupe.decision === "merged" && dedupe.target_cluster_id) {
      const targetCluster = workingPool.find(
        (w) => w.summary.cluster_id === dedupe.target_cluster_id
      );
      if (targetCluster) {
        const nextAggMembers = [...targetCluster.aggregationMembers, newAggMember];
        const nextAuditMembers = [...targetCluster.auditMembers, newAuditMember];
        const aggregated = aggregateClusterMembers(nextAggMembers);

        const clusterAudit = auditCluster({
          cluster_id: targetCluster.summary.cluster_id,
          location: aggregated.location,
          people_count: aggregated.people_count,
          resources_needed: aggregated.resources_needed,
          members: nextAuditMembers,
        });

        clusterAuditItem = {
          verdict: clusterAudit.verdict,
          hallucination_flags: clusterAudit.hallucination_flags,
          needs_human_verification: clusterAudit.needs_human_verification,
          verification_reasons: clusterAudit.verification_reasons,
          audit_notes: clusterAudit.audit_notes,
        };

        if (clusterAudit.split_required) {
          dedupe = {
            ...dedupe,
            decision: "new_cluster",
            target_cluster_id: null,
            matched_on_location: null,
            merge_blocked_reason: "NO_LOCATION_EVIDENCE",
            dedupe_reason: clusterAudit.audit_notes.slice(0, 400),
          };
          workingPool.push({
            summary: {
              cluster_id: entry.messageId,
              primary_report_id: entry.messageId,
              member_report_ids: [entry.messageId],
              primary_masked_text: entry.maskedText,
              location: pr.extraction.location,
              urgency: pr.finalUrgency,
              people_count: pr.extraction.people_count,
              injuries: pr.extraction.injuries,
              resources_needed: pr.extraction.resources_needed,
              confidence: pr.extraction.confidence,
              receivedAt: entry.receivedAt,
              verification_status: "needs_verification",
            },
            aggregationMembers: [newAggMember],
            auditMembers: [newAuditMember],
            sourceReasons: Array.from(
              new Set([
                ...postDedupeVerif.reasons,
                ...clusterAudit.verification_reasons,
              ])
            ),
            dedupeDecision: dedupe.decision,
            extractionMode: pr.extraction.extraction_mode,
          });
        } else {
          targetCluster.aggregationMembers = nextAggMembers;
          targetCluster.auditMembers = nextAuditMembers;
          targetCluster.sourceReasons = Array.from(
            new Set([
              ...targetCluster.sourceReasons,
              ...postDedupeVerif.reasons,
              ...clusterAudit.verification_reasons,
              ...(aggregated.verificationOutcomeConflict
                ? ["Verified report merged with unverified report"]
                : []),
            ])
          );
          if (pr.extraction.extraction_mode === "fallback") {
            targetCluster.extractionMode = "fallback";
          }
          const nextStatus =
            aggregated.verificationOutcomeConflict ||
            aggregated.hasNeedsVerificationMember ||
            clusterAudit.needs_human_verification
              ? "needs_verification"
              : targetCluster.summary.verification_status;

          targetCluster.summary = {
            cluster_id: targetCluster.summary.cluster_id,
            primary_report_id: aggregated.primary_report_id,
            member_report_ids: aggregated.member_report_ids,
            primary_masked_text: aggregated.primary_masked_text,
            location: aggregated.location,
            urgency: aggregated.urgency,
            people_count: clusterAudit.repaired_people_count,
            injuries: aggregated.injuries,
            resources_needed: clusterAudit.repaired_resources_needed,
            confidence: aggregated.confidence,
            receivedAt: aggregated.receivedAt,
            verification_status: nextStatus,
          };
        }
      }
    } else {
      workingPool.push({
        summary: {
          cluster_id: entry.messageId,
          primary_report_id: entry.messageId,
          member_report_ids: [entry.messageId],
          primary_masked_text: entry.maskedText,
          location: pr.extraction.location,
          urgency: pr.finalUrgency,
          people_count: pr.extraction.people_count,
          injuries: pr.extraction.injuries,
          resources_needed: pr.extraction.resources_needed,
          confidence: pr.extraction.confidence,
          receivedAt: entry.receivedAt,
          verification_status: candidateStatus,
        },
        aggregationMembers: [newAggMember],
        auditMembers: [newAuditMember],
        sourceReasons: postDedupeVerif.reasons,
        dedupeDecision: dedupe.decision,
        extractionMode: pr.extraction.extraction_mode,
      });
    }

    outputs.push({
      ...pr,
      messageId: entry.messageId,
      maskedText: entry.maskedText,
      receivedAt: entry.receivedAt,
      injectionSignals: entry.injectionSignals,
      dedupe,
      clusterAudit: clusterAuditItem,
    });
  }

  const plannerInputs: PlannerInput[] = workingPool.map((w) => {
    const agg = aggregateClusterMembers(w.aggregationMembers);
    return {
      clusterId: w.summary.cluster_id,
      urgency: w.summary.urgency,
      priority_score: agg.priority_score,
      location: w.summary.location,
      people_count: w.summary.people_count,
      injuries: w.summary.injuries,
      injury_detail: agg.injury_detail,
      resources_needed: w.summary.resources_needed,
      source_reasons: w.sourceReasons,
      maskedTexts: w.aggregationMembers.map((m) => m.maskedText),
      verification_status: w.summary.verification_status,
      dedupe_decision: w.dedupeDecision,
      extraction_mode: w.extractionMode,
    };
  });

  const rawPlanResult = await generateResponsePlan(plannerInputs, {
    retryDelayMs: options.retryDelayMs,
    forceFallback: options.forceFallback,
  });
  const { auditedPlans, plan_audit } = auditPlan(
    plannerInputs,
    rawPlanResult.plans
  );

  return {
    items: outputs,
    plans: auditedPlans,
    plannerInputs,
    plannerSummary: {
      planner_mode: rawPlanResult.planner_mode,
      cluster_count: auditedPlans.length,
      fallback_reason: rawPlanResult.fallback_reason,
    },
    planAudit: plan_audit,
  };
}
