import "server-only";
import {
  buildDeterministicBatchPlan,
  buildDeterministicClusterPlan,
  sortClustersForPlanning,
  validateAndCleanClusterPlan,
} from "@/lib/capabilities";
import {
  GeminiError,
  generateStructured,
  mapGeminiErrorToFallbackReason,
} from "@/lib/gemini";
import { logger } from "@/lib/logger";
import {
  buildUserPrompt,
  plannerBatchResponseSchema,
  systemPrompt,
} from "@/prompts/planner.v1";
import {
  PlannerInputSchema,
  PlannerModelBatchOutputSchema,
  type PlannerInput,
  type PlannerMode,
  type PlannerOutput,
} from "@/schemas/agents";

export const MAX_LLM_PLAN_CLUSTERS = 25;

export interface GeneratePlanResult {
  plans: PlannerOutput[];
  planner_mode: PlannerMode;
  fallback_reason: string | null;
  dropped_teams: number;
  dropped_units: number;
}

export interface GeneratePlanOptions {
  retryDelayMs?: number;
  forceFallback?: boolean;
}

/**
 * Generates a suggestion-only response plan for active (non-rejected) clusters
 * in a single Gemini call (capped at 25 clusters in the prompt), validated and
 * cleaned deterministically against the capability matrix.
 */
export async function generateResponsePlan(
  clusters: readonly PlannerInput[],
  options: GeneratePlanOptions = {}
): Promise<GeneratePlanResult> {
  const validatedInputs = clusters.map((c) => PlannerInputSchema.parse(c));
  const sortedActive = sortClustersForPlanning(validatedInputs);

  if (sortedActive.length === 0) {
    return {
      plans: [],
      planner_mode: "fallback",
      fallback_reason: null,
      dropped_teams: 0,
      dropped_units: 0,
    };
  }

  const forcedFallback =
    Boolean(options.forceFallback) ||
    process.env.FORCE_FALLBACK?.trim().toLowerCase() === "true";

  if (forcedFallback) {
    return {
      plans: buildDeterministicBatchPlan(sortedActive, "FORCED"),
      planner_mode: "fallback",
      fallback_reason: "FORCED",
      dropped_teams: 0,
      dropped_units: 0,
    };
  }

  const llmSubset = sortedActive.slice(0, MAX_LLM_PLAN_CLUSTERS);
  const overflowSubset = sortedActive.slice(MAX_LLM_PLAN_CLUSTERS);

  let rawModelOutput: unknown;
  try {
    rawModelOutput = await generateStructured({
      systemPrompt,
      userContent: buildUserPrompt(llmSubset),
      responseSchema: plannerBatchResponseSchema,
      retryDelayMs: options.retryDelayMs,
    });
  } catch (err) {
    const fallbackReason =
      err instanceof GeminiError
        ? mapGeminiErrorToFallbackReason(err)
        : "GEMINI_NETWORK";
    logger.warn("planner_fallback_engaged", {
      clusterCount: sortedActive.length,
      fallbackReason,
    });
    return {
      plans: buildDeterministicBatchPlan(sortedActive, fallbackReason),
      planner_mode: "fallback",
      fallback_reason: fallbackReason,
      dropped_teams: 0,
      dropped_units: 0,
    };
  }

  const parsedModel = PlannerModelBatchOutputSchema.safeParse(rawModelOutput);
  if (!parsedModel.success) {
    logger.warn("planner_zod_validation_failed", {
      clusterCount: sortedActive.length,
    });
    return {
      plans: buildDeterministicBatchPlan(sortedActive, "GEMINI_INVALID_OUTPUT"),
      planner_mode: "fallback",
      fallback_reason: "GEMINI_INVALID_OUTPUT",
      dropped_teams: 0,
      dropped_units: 0,
    };
  }

  const modelByClusterId = new Map(
    parsedModel.data.plans.map((entry) => [entry.clusterId, entry])
  );

  let totalDroppedTeams = 0;
  let totalDroppedUnits = 0;
  const cleanedPlans: PlannerOutput[] = [];

  for (const cluster of llmSubset) {
    const modelClusterPlan = modelByClusterId.get(cluster.clusterId) ?? null;
    if (!modelClusterPlan) {
      cleanedPlans.push(
        buildDeterministicClusterPlan(cluster, "GEMINI_MISSING_CLUSTER")
      );
      continue;
    }

    const cleaned = validateAndCleanClusterPlan(
      cluster,
      modelClusterPlan,
      "gemini",
      null
    );
    totalDroppedTeams += cleaned.droppedTeamsCount;
    totalDroppedUnits += cleaned.droppedUnitsCount;
    cleanedPlans.push(cleaned.plan);
  }

  for (const extraCluster of overflowSubset) {
    cleanedPlans.push(buildDeterministicClusterPlan(extraCluster, null));
  }

  return {
    plans: cleanedPlans,
    planner_mode: "gemini",
    fallback_reason: null,
    dropped_teams: totalDroppedTeams,
    dropped_units: totalDroppedUnits,
  };
}
