import "server-only";
import {
  GeminiError,
  generateStructured,
  mapGeminiErrorToFallbackReason,
} from "@/lib/gemini";
import { logger } from "@/lib/logger";
import { canAttemptMerge } from "@/lib/normalize";
import {
  SIMILARITY_THRESHOLDS,
  evaluatePairSimilarity,
  type PairSimilarityEvaluation,
} from "@/lib/similarity";
import {
  buildUserPrompt,
  deduperResponseSchema,
  systemPrompt,
} from "@/prompts/deduper.v1";
import {
  DeduperInputSchema,
  DeduperModelOutputSchema,
  DeduperOutputSchema,
  type DeduperInput,
  type DeduperOutput,
  type ExistingClusterSummary,
} from "@/schemas/agents";

interface EvaluatedClusterMatch {
  cluster: ExistingClusterSummary;
  evaluation: PairSimilarityEvaluation;
}

function compareMatchPriority(
  a: EvaluatedClusterMatch,
  b: EvaluatedClusterMatch
): number {
  if (b.evaluation.compositeScore !== a.evaluation.compositeScore) {
    return b.evaluation.compositeScore - a.evaluation.compositeScore;
  }
  if (b.evaluation.locationSimilarity !== a.evaluation.locationSimilarity) {
    return b.evaluation.locationSimilarity - a.evaluation.locationSimilarity;
  }
  return Date.parse(b.cluster.receivedAt) - Date.parse(a.cluster.receivedAt);
}

export interface DedupeCandidateOptions {
  retryDelayMs?: number;
  forceFallback?: boolean;
}

/**
 * Evaluates a single cleaned report against up to 100 active existing clusters.
 * Enforces hard NO_LOCATION_EVIDENCE gating before scoring or Gemini calls.
 */
export async function dedupeCandidate(
  input: DeduperInput,
  options: DedupeCandidateOptions = {}
): Promise<DeduperOutput> {
  const validInput = DeduperInputSchema.parse(input);
  const { candidate, existing_clusters } = validInput;

  const selfLocationGate = canAttemptMerge(candidate.location, candidate.location);
  if (!selfLocationGate.allowed) {
    return DeduperOutputSchema.parse({
      messageId: candidate.messageId,
      decision: "new_cluster",
      target_cluster_id: null,
      matched_on_location: null,
      similarity_score: 0,
      location_similarity: 0,
      merge_blocked_reason: "NO_LOCATION_EVIDENCE",
      dedupe_reason: "Merge blocked: no location evidence in incoming report.",
      deduper_mode: "deterministic",
      fallback_reason: null,
    });
  }

  const activeClusters = existing_clusters.filter(
    (cluster) => cluster.verification_status !== "rejected"
  );

  if (activeClusters.length === 0) {
    return DeduperOutputSchema.parse({
      messageId: candidate.messageId,
      decision: "new_cluster",
      target_cluster_id: null,
      matched_on_location: null,
      similarity_score: 0,
      location_similarity: 0,
      merge_blocked_reason: null,
      dedupe_reason: "No active existing clusters to compare.",
      deduper_mode: "deterministic",
      fallback_reason: null,
    });
  }

  const evaluated: EvaluatedClusterMatch[] = activeClusters.map((cluster) => ({
    cluster,
    evaluation: evaluatePairSimilarity(candidate, {
      maskedText: cluster.primary_masked_text,
      receivedAt: cluster.receivedAt,
      location: cluster.location,
      people_count: cluster.people_count,
      injuries: cluster.injuries,
      resources_needed: cluster.resources_needed,
    }),
  }));

  const unblockedMatches = evaluated.filter(
    (item) => item.evaluation.route !== "blocked_no_location"
  );

  if (unblockedMatches.length === 0) {
    return DeduperOutputSchema.parse({
      messageId: candidate.messageId,
      decision: "new_cluster",
      target_cluster_id: null,
      matched_on_location: null,
      similarity_score: 0,
      location_similarity: 0,
      merge_blocked_reason: "NO_LOCATION_EVIDENCE",
      dedupe_reason:
        "Merge blocked: existing candidate clusters have no location evidence.",
      deduper_mode: "deterministic",
      fallback_reason: null,
    });
  }

  const deterministicMerges = unblockedMatches
    .filter(
      (item) =>
        item.evaluation.route === "deterministic_merge" &&
        item.evaluation.distinctiveLocationMatch &&
        !item.evaluation.detailConflict
    )
    .sort(compareMatchPriority);

  if (deterministicMerges.length > 0) {
    const best = deterministicMerges[0]!;
    return DeduperOutputSchema.parse({
      messageId: candidate.messageId,
      decision: "merged",
      target_cluster_id: best.cluster.cluster_id,
      matched_on_location: best.cluster.location,
      similarity_score: best.evaluation.compositeScore,
      location_similarity: best.evaluation.locationSimilarity,
      merge_blocked_reason: null,
      dedupe_reason: best.evaluation.reason,
      deduper_mode: "deterministic",
      fallback_reason: null,
    });
  }

  const grayZoneMatches = unblockedMatches
    .filter((item) => item.evaluation.route === "gray_zone")
    .sort(compareMatchPriority);

  if (grayZoneMatches.length > 0) {
    const best = grayZoneMatches[0]!;
    const forcedFallback =
      Boolean(options.forceFallback) ||
      process.env.FORCE_FALLBACK?.trim().toLowerCase() === "true";

    if (forcedFallback) {
      return DeduperOutputSchema.parse({
        messageId: candidate.messageId,
        decision: "possible_duplicate",
        target_cluster_id: best.cluster.cluster_id,
        matched_on_location: best.cluster.location,
        similarity_score: best.evaluation.compositeScore,
        location_similarity: best.evaluation.locationSimilarity,
        merge_blocked_reason: null,
        dedupe_reason:
          "Gray-zone match held as possible duplicate (fallback mode forced).",
        deduper_mode: "fallback",
        fallback_reason: "FORCED",
      });
    }

    let rawModelOutput: unknown;
    try {
      rawModelOutput = await generateStructured({
        systemPrompt,
        userContent: buildUserPrompt(candidate, best.cluster),
        responseSchema: deduperResponseSchema,
        retryDelayMs: options.retryDelayMs,
      });
    } catch (err) {
      const reason =
        err instanceof GeminiError
          ? mapGeminiErrorToFallbackReason(err)
          : "GEMINI_NETWORK";
      logger.warn("deduper_fallback_engaged", {
        messageId: candidate.messageId,
        fallbackReason: reason,
      });
      return DeduperOutputSchema.parse({
        messageId: candidate.messageId,
        decision: "possible_duplicate",
        target_cluster_id: best.cluster.cluster_id,
        matched_on_location: best.cluster.location,
        similarity_score: best.evaluation.compositeScore,
        location_similarity: best.evaluation.locationSimilarity,
        merge_blocked_reason: null,
        dedupe_reason:
          "Gray-zone match held as possible duplicate (AI verification unavailable).",
        deduper_mode: "fallback",
        fallback_reason: reason,
      });
    }

    const parsedModel = DeduperModelOutputSchema.safeParse(rawModelOutput);
    if (!parsedModel.success) {
      logger.warn("deduper_zod_validation_failed", {
        messageId: candidate.messageId,
      });
      return DeduperOutputSchema.parse({
        messageId: candidate.messageId,
        decision: "possible_duplicate",
        target_cluster_id: best.cluster.cluster_id,
        matched_on_location: best.cluster.location,
        similarity_score: best.evaluation.compositeScore,
        location_similarity: best.evaluation.locationSimilarity,
        merge_blocked_reason: null,
        dedupe_reason:
          "Gray-zone match held as possible duplicate (invalid AI output).",
        deduper_mode: "fallback",
        fallback_reason: "GEMINI_INVALID_OUTPUT",
      });
    }

    const judgment = parsedModel.data;
    const confirmedMerge =
      judgment.same_incident &&
      judgment.confidence >= SIMILARITY_THRESHOLDS.GEMINI_MERGE_CONFIDENCE_MIN &&
      best.evaluation.distinctiveLocationMatch &&
      !best.evaluation.incidentTypeConflict &&
      !best.evaluation.detailConflict &&
      best.evaluation.locationSimilarity >=
        SIMILARITY_THRESHOLDS.LOCATION_MIN_SIMILARITY;

    if (confirmedMerge) {
      return DeduperOutputSchema.parse({
        messageId: candidate.messageId,
        decision: "merged",
        target_cluster_id: best.cluster.cluster_id,
        matched_on_location: best.cluster.location,
        similarity_score: best.evaluation.compositeScore,
        location_similarity: best.evaluation.locationSimilarity,
        merge_blocked_reason: null,
        dedupe_reason: judgment.reason,
        deduper_mode: "gemini",
        fallback_reason: null,
      });
    }

    return DeduperOutputSchema.parse({
      messageId: candidate.messageId,
      decision: "possible_duplicate",
      target_cluster_id: best.cluster.cluster_id,
      matched_on_location: best.cluster.location,
      similarity_score: best.evaluation.compositeScore,
      location_similarity: best.evaluation.locationSimilarity,
      merge_blocked_reason: null,
      dedupe_reason: judgment.reason,
      deduper_mode: "gemini",
      fallback_reason: null,
    });
  }

  const conflictMatches = unblockedMatches
    .filter((item) => item.evaluation.route === "type_conflict_possible_duplicate")
    .sort(compareMatchPriority);

  if (conflictMatches.length > 0) {
    const best = conflictMatches[0]!;
    return DeduperOutputSchema.parse({
      messageId: candidate.messageId,
      decision: "possible_duplicate",
      target_cluster_id: best.cluster.cluster_id,
      matched_on_location: best.cluster.location,
      similarity_score: best.evaluation.compositeScore,
      location_similarity: best.evaluation.locationSimilarity,
      merge_blocked_reason: null,
      dedupe_reason: best.evaluation.reason,
      deduper_mode: "deterministic",
      fallback_reason: null,
    });
  }

  const closestRejected = [...unblockedMatches].sort(compareMatchPriority)[0]!;
  return DeduperOutputSchema.parse({
    messageId: candidate.messageId,
    decision: "new_cluster",
    target_cluster_id: null,
    matched_on_location: null,
    similarity_score: closestRejected.evaluation.compositeScore,
    location_similarity: closestRejected.evaluation.locationSimilarity,
    merge_blocked_reason: null,
    dedupe_reason: closestRejected.evaluation.reason,
    deduper_mode: "deterministic",
    fallback_reason: null,
  });
}
