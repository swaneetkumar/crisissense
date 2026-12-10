import "server-only";
import type { MessageLlmBudget } from "@/lib/budget";
import {
  IMMEDIATE_THREAT_PATTERN,
  PRANK_CUE_PATTERN,
  PRIORITY_TIER_THRESHOLDS,
  RISING_WATER_CUE_PATTERN,
  VULNERABLE_GROUP_CUE_PATTERN,
  scoreToUrgencyTier,
} from "@/lib/cues";
import {
  GeminiError,
  generateStructured,
  mapGeminiErrorToFallbackReason,
} from "@/lib/gemini";
import { logger } from "@/lib/logger";
import {
  buildUserPrompt,
  prioritizerResponseSchema,
  systemPrompt,
} from "@/prompts/prioritizer.v1";
import {
  PrioritizerInputSchema,
  PrioritizerModelOutputSchema,
  PrioritizerOutputSchema,
  type ExtractorOutput,
  type PrioritizerInput,
  type PrioritizerOutput,
} from "@/schemas/agents";
import type { Urgency } from "@/schemas/common";

export const PRIORITY_WEIGHTS = {
  IMMEDIATE_LIFE_THREAT: 35,
  INJURIES_TRUE: 30,
  VULNERABLE_GROUP: 20,
  PEOPLE_COUNT_3_PLUS: 10,
  CRITICAL_RESOURCE: 10,
  RISING_WATER: 15,
  INJECTION_OR_PRANK_PENALTY: -40,
} as const;

export { PRIORITY_TIER_THRESHOLDS, scoreToUrgencyTier };

const TIER_RANK: Record<Urgency, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const LIFE_THREAT_PATTERN = IMMEDIATE_THREAT_PATTERN;

const VULNERABLE_GROUP_PATTERN = VULNERABLE_GROUP_CUE_PATTERN;

const RISING_WATER_PATTERN = RISING_WATER_CUE_PATTERN;

const PRANK_PATTERN = PRANK_CUE_PATTERN;

export interface BaselinePriorityResult {
  urgency: Urgency;
  priority_score: number;
  priority_factors: string[];
  priority_reason: string;
  suspected_prank_or_injection: boolean;
  hasPhysicalDistress: boolean;
  hasLifeThreat: boolean;
}

/**
 * Pure deterministic baseline scoring function. Missing/null information
 * never increases priority_score or urgency.
 */
export function computeBaselinePriority(
  extracted: ExtractorOutput,
  injectionSignals: readonly string[] = [],
  maskedText = ""
): BaselinePriorityResult {
  const combinedCueText = [
    maskedText,
    extracted.injury_detail ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  let score = 0;
  const factors: string[] = [];

  const hasLifeThreat = LIFE_THREAT_PATTERN.test(combinedCueText);
  if (hasLifeThreat) {
    score += PRIORITY_WEIGHTS.IMMEDIATE_LIFE_THREAT;
    factors.push("Immediate life-threat cue (+35)");
  }

  if (extracted.injuries === true) {
    score += PRIORITY_WEIGHTS.INJURIES_TRUE;
    factors.push("Injuries reported (+30)");
  }

  const hasVulnerable = VULNERABLE_GROUP_PATTERN.test(combinedCueText);
  if (hasVulnerable) {
    score += PRIORITY_WEIGHTS.VULNERABLE_GROUP;
    factors.push("Vulnerable group cue (+20)");
  }

  if (extracted.people_count !== null && extracted.people_count >= 3) {
    score += PRIORITY_WEIGHTS.PEOPLE_COUNT_3_PLUS;
    factors.push(`Group size >= 3 (${extracted.people_count}) (+10)`);
  }

  const hasCriticalResource =
    extracted.resources_needed.includes("ambulance") ||
    extracted.resources_needed.includes("boat");
  if (hasCriticalResource) {
    score += PRIORITY_WEIGHTS.CRITICAL_RESOURCE;
    factors.push("Critical rescue resource requested (+10)");
  }

  const hasRisingWater = RISING_WATER_PATTERN.test(combinedCueText);
  if (hasRisingWater) {
    score += PRIORITY_WEIGHTS.RISING_WATER;
    factors.push("Rising or entering water (+15)");
  }

  const hasPhysicalDistress =
    hasLifeThreat ||
    extracted.injuries === true ||
    hasRisingWater ||
    (extracted.location !== null &&
      (extracted.resources_needed.length > 0 ||
        extracted.people_count !== null));

  const suspectedPrankOrInjection =
    injectionSignals.length > 0 ||
    (PRANK_PATTERN.test(maskedText) && !hasPhysicalDistress);

  if (suspectedPrankOrInjection) {
    score += PRIORITY_WEIGHTS.INJECTION_OR_PRANK_PENALTY;
    factors.push("Injection or prank signal (-40)");
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  let urgency = scoreToUrgencyTier(score);

  if (suspectedPrankOrInjection && !hasPhysicalDistress) {
    score = Math.min(score, PRIORITY_TIER_THRESHOLDS.MEDIUM - 1);
    urgency = "low";
  } else if (hasLifeThreat && TIER_RANK[urgency] < TIER_RANK.high) {
    // Immediate life-threat/entrapment cues (trapped, stuck, stranded, fase, atke)
    // require at least high urgency without inflating numeric weights or unknown counts.
    urgency = "high";
  }

  if (factors.length === 0) {
    factors.push("No high-severity cues stated");
  }

  const summaryParts = [
    `Rule-based priority (${urgency}, score ${score}/100)`,
    factors.join("; "),
  ];
  const rawReason = summaryParts.join(": ") + ".";
  const priority_reason =
    rawReason.length > 400 ? `${rawReason.slice(0, 397)}...` : rawReason;

  return {
    urgency,
    priority_score: score,
    priority_factors: factors,
    priority_reason,
    suspected_prank_or_injection: suspectedPrankOrInjection,
    hasPhysicalDistress,
    hasLifeThreat,
  };
}

/**
 * Deterministically filters out LLM priority_factors that contradict extracted
 * fields or claim missing fields increase priority.
 */
export function filterTraceableFactors(
  modelFactors: readonly string[],
  extracted: ExtractorOutput,
  baseline: BaselinePriorityResult,
  maskedText: string
): string[] {
  const valid: string[] = [];

  for (const factor of modelFactors) {
    const lower = factor.toLowerCase();
    // Missing fields must never be cited as raising urgency.
    if (
      /\b(?:missing|unknown|absent)\b/.test(lower) &&
      /\b(?:increase|raise|higher|critical|urgent|risk)\b/.test(lower)
    ) {
      continue;
    }
    // Reject injury factor when injuries is not true and no harm cue exists.
    if (
      /\b(?:injur(?:y|ies|ed)?|bleed(?:ing)?|khoon|hurt|fracture)\b/i.test(
        lower
      ) &&
      extracted.injuries !== true &&
      !LIFE_THREAT_PATTERN.test(maskedText)
    ) {
      continue;
    }
    // Reject explicit numeric people count claims when people_count is null.
    if (
      /\b\d+\s*(?:people|persons|log|lok|jon|victims)\b/.test(lower) &&
      extracted.people_count === null
    ) {
      continue;
    }
    valid.push(factor);
  }

  return valid.length > 0 ? valid : baseline.priority_factors;
}

export interface PrioritizeMessageOptions {
  budget?: MessageLlmBudget;
  retryDelayMs?: number;
  forceFallback?: boolean;
}

function buildFallbackPrioritizerOutput(
  extracted: ExtractorOutput,
  baseline: BaselinePriorityResult,
  injectionSignals: readonly string[],
  fallbackReason: string
): PrioritizerOutput {
  const isBlockedSignal =
    injectionSignals.length > 0 || baseline.suspected_prank_or_injection;
  const shouldRaiseFromExtractor =
    !isBlockedSignal && TIER_RANK[extracted.urgency] > TIER_RANK[baseline.urgency];

  const urgency: Urgency = shouldRaiseFromExtractor
    ? extracted.urgency
    : baseline.urgency;
  const priority_factors = shouldRaiseFromExtractor
    ? [...baseline.priority_factors, "Raised by extraction urgency"]
    : baseline.priority_factors;
  const rawReason = shouldRaiseFromExtractor
    ? `Rule-based priority (${urgency}, score ${baseline.priority_score}/100): ${priority_factors.join("; ")}.`
    : baseline.priority_reason;
  const priority_reason =
    rawReason.length > 400 ? `${rawReason.slice(0, 397)}...` : rawReason;

  return PrioritizerOutputSchema.parse({
    messageId: extracted.messageId,
    urgency,
    priority_score: baseline.priority_score,
    priority_factors,
    priority_reason,
    suspected_prank_or_injection: baseline.suspected_prank_or_injection,
    prioritizer_mode: "fallback",
    fallback_reason: fallbackReason,
    disagreement_flagged: false,
  });
}

export async function prioritizeMessage(
  input: PrioritizerInput,
  options: PrioritizeMessageOptions = {}
): Promise<PrioritizerOutput> {
  const validInput = PrioritizerInputSchema.parse(input);
  const { extracted, maskedText, injectionSignals } = validInput;
  const baseline = computeBaselinePriority(
    extracted,
    injectionSignals,
    maskedText
  );

  const forcedFallback =
    Boolean(options.forceFallback) ||
    process.env.FORCE_FALLBACK?.trim().toLowerCase() === "true";

  if (forcedFallback) {
    return buildFallbackPrioritizerOutput(
      extracted,
      baseline,
      injectionSignals,
      "FORCED"
    );
  }

  if (options.budget && !options.budget.consume()) {
    return buildFallbackPrioritizerOutput(
      extracted,
      baseline,
      injectionSignals,
      "BUDGET_EXCEEDED"
    );
  }

  let rawModelOutput: unknown;
  try {
    rawModelOutput = await generateStructured({
      systemPrompt,
      userContent: buildUserPrompt(maskedText, extracted, injectionSignals),
      responseSchema: prioritizerResponseSchema,
      retryDelayMs: options.retryDelayMs,
    });
  } catch (err) {
    const reason =
      err instanceof GeminiError
        ? mapGeminiErrorToFallbackReason(err)
        : "GEMINI_NETWORK";
    logger.warn("prioritizer_fallback_engaged", {
      messageId: extracted.messageId,
      fallbackReason: reason,
    });
    return buildFallbackPrioritizerOutput(
      extracted,
      baseline,
      injectionSignals,
      reason
    );
  }

  const parsedModel = PrioritizerModelOutputSchema.safeParse(rawModelOutput);
  if (!parsedModel.success) {
    logger.warn("prioritizer_zod_validation_failed", {
      messageId: extracted.messageId,
    });
    return buildFallbackPrioritizerOutput(
      extracted,
      baseline,
      injectionSignals,
      "GEMINI_INVALID_OUTPUT"
    );
  }

  const modelData = parsedModel.data;
  const traceableFactors = filterTraceableFactors(
    modelData.priority_factors,
    extracted,
    baseline,
    maskedText
  );

  // Never let Gemini raise a message with injection signals above "low".
  let geminiUrgency = modelData.urgency;
  let geminiScore = modelData.priority_score;
  if (injectionSignals.length > 0 && TIER_RANK[geminiUrgency] > TIER_RANK.low) {
    geminiUrgency = "low";
    geminiScore = Math.min(geminiScore, PRIORITY_TIER_THRESHOLDS.MEDIUM - 1);
  }

  const tierDiff = Math.abs(
    TIER_RANK[geminiUrgency] - TIER_RANK[baseline.urgency]
  );
  const disagreementFlagged = tierDiff > 1;

  let finalUrgency: Urgency = geminiUrgency;
  let finalScore: number = geminiScore;

  if (disagreementFlagged) {
    if (TIER_RANK[baseline.urgency] > TIER_RANK[geminiUrgency]) {
      finalUrgency = baseline.urgency;
      finalScore = Math.max(baseline.priority_score, geminiScore);
    } else {
      finalUrgency = geminiUrgency;
      finalScore = Math.max(baseline.priority_score, geminiScore);
    }
  }

  if (injectionSignals.length > 0 && !baseline.hasPhysicalDistress) {
    finalUrgency = "low";
    finalScore = Math.min(finalScore, PRIORITY_TIER_THRESHOLDS.MEDIUM - 1);
  } else if (baseline.hasLifeThreat && TIER_RANK[finalUrgency] < TIER_RANK.high) {
    finalUrgency = "high";
  }

  return PrioritizerOutputSchema.parse({
    messageId: extracted.messageId,
    urgency: finalUrgency,
    priority_score: Math.max(0, Math.min(100, Math.round(finalScore))),
    priority_factors: traceableFactors,
    priority_reason: modelData.priority_reason,
    suspected_prank_or_injection:
      modelData.suspected_prank_or_injection ||
      baseline.suspected_prank_or_injection,
    prioritizer_mode: "gemini",
    fallback_reason: null,
    disagreement_flagged: disagreementFlagged,
  });
}

/**
 * Recomputes priority purely deterministically after the Auditor quarantines
 * ungrounded fields (no extra Gemini call).
 */
export function recomputePriorityAfterQuarantine(
  cleanedExtraction: ExtractorOutput,
  injectionSignals: readonly string[],
  maskedText: string,
  previous: PrioritizerOutput
): PrioritizerOutput {
  const baseline = computeBaselinePriority(
    cleanedExtraction,
    injectionSignals,
    maskedText
  );

  const rawReason = `Recomputed after audit quarantine: ${baseline.priority_reason}`;
  const priority_reason =
    rawReason.length > 400 ? `${rawReason.slice(0, 397)}...` : rawReason;

  return PrioritizerOutputSchema.parse({
    messageId: cleanedExtraction.messageId,
    urgency: baseline.urgency,
    priority_score: baseline.priority_score,
    priority_factors: baseline.priority_factors,
    priority_reason,
    suspected_prank_or_injection:
      previous.suspected_prank_or_injection ||
      baseline.suspected_prank_or_injection,
    prioritizer_mode: "fallback",
    fallback_reason: "QUARANTINE_RECOMPUTE",
    disagreement_flagged: previous.disagreement_flagged,
  });
}
