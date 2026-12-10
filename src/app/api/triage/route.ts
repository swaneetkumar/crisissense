import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ExtractionError } from "@/agents/extractor";
import {
  runDedupeAndClusterAuditForBatch,
  runTriagePipelineForMessage,
  type TriagePipelineResult,
} from "@/agents/pipeline";
import { apiErrorJson, readAndValidateJsonRequest } from "@/lib/api-guards";
import { getGeminiModelName } from "@/lib/gemini";
import { logger } from "@/lib/logger";
import { maskPII } from "@/lib/pii";
import { extractClientIp, triageRateLimiter } from "@/lib/rate-limit";
import { sanitizeCitizenMessage } from "@/lib/sanitize";
import { version as extractorPromptVersion } from "@/prompts/extractor.v1";
import type { ExistingClusterSummary } from "@/schemas/agents";
import {
  MAX_REQUEST_BYTES,
  TriageRequestSchema,
  type TriageResultItem,
} from "@/schemas/api";

const PIPELINE_CONCURRENCY = 2;

function sanitizeExistingClusterSummary(
  cluster: ExistingClusterSummary
): ExistingClusterSummary {
  const safeText = sanitizeCitizenMessage(
    maskPII(cluster.primary_masked_text).maskedText
  ).sanitizedText;
  const safeLocation = cluster.location
    ? sanitizeCitizenMessage(maskPII(cluster.location).maskedText).sanitizedText || null
    : null;
  return {
    ...cluster,
    primary_masked_text: safeText || "[Empty]",
    location: safeLocation,
  };
}

async function mapWithConcurrencyLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();

  try {
    const clientIp = extractClientIp(request.headers);
    const rateLimit = triageRateLimiter.check(clientIp);
    if (!rateLimit.allowed) {
      logger.warn("triage_rate_limited", { requestId });
      return apiErrorJson(
        429,
        "RATE_LIMITED",
        "Too many requests. Please try again shortly.",
        { "Retry-After": String(rateLimit.retryAfterSeconds) }
      );
    }

    const bodyCheck = await readAndValidateJsonRequest(
      request,
      TriageRequestSchema,
      MAX_REQUEST_BYTES,
      "Invalid triage request payload."
    );
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }

    const messages = bodyCheck.data.messages;
    const existing_clusters = bodyCheck.data.existing_clusters.map(
      sanitizeExistingClusterSummary
    );

  interface PerMessageStageEntry {
    messageId: string;
    maskedText: string;
    receivedAt: string;
    piiRedactedCount: number;
    injectionSignals: string[];
    pipelineResult: TriagePipelineResult | null;
    errorResult?: TriageResultItem;
  }

  const stageEntries = await mapWithConcurrencyLimit<string, PerMessageStageEntry>(
    messages,
    PIPELINE_CONCURRENCY,
    async (rawMessage) => {
      const messageId = crypto.randomUUID();
      const receivedAt = new Date().toISOString();

      const piiResult = maskPII(rawMessage);
      const sanitized = sanitizeCitizenMessage(piiResult.maskedText);

      if (!sanitized.sanitizedText) {
        return {
          messageId,
          maskedText: "",
          receivedAt,
          piiRedactedCount: piiResult.piiRedactedCount,
          injectionSignals: sanitized.injectionSignals,
          pipelineResult: null,
          errorResult: {
            messageId,
            maskedText: "",
            piiRedactedCount: piiResult.piiRedactedCount,
            injectionSignals: sanitized.injectionSignals,
            error: "EXTRACTION_FAILED",
            errorCode: "EMPTY_AFTER_SANITIZE",
          },
        };
      }

      try {
        const pipelineResult = await runTriagePipelineForMessage({
          messageId,
          maskedText: sanitized.sanitizedText,
          receivedAt,
          piiRedactedCount: piiResult.piiRedactedCount,
          injectionSignals: sanitized.injectionSignals,
        });

        return {
          messageId,
          maskedText: sanitized.sanitizedText,
          receivedAt,
          piiRedactedCount: piiResult.piiRedactedCount,
          injectionSignals: sanitized.injectionSignals,
          pipelineResult,
        };
      } catch (err) {
        const errorCode =
          err instanceof ExtractionError ? err.code : "EXTRACTION_FAILED";
        return {
          messageId,
          maskedText: sanitized.sanitizedText,
          receivedAt,
          piiRedactedCount: piiResult.piiRedactedCount,
          injectionSignals: sanitized.injectionSignals,
          pipelineResult: null,
          errorResult: {
            messageId,
            maskedText: sanitized.sanitizedText,
            piiRedactedCount: piiResult.piiRedactedCount,
            injectionSignals: sanitized.injectionSignals,
            error: "EXTRACTION_FAILED",
            errorCode,
          },
        };
      }
    }
  );

  const batchOutcome = await runDedupeAndClusterAuditForBatch(
    stageEntries,
    existing_clusters
  );

  const results: TriageResultItem[] = stageEntries.map((entry, idx) => {
    if (entry.errorResult) {
      return entry.errorResult;
    }
    const item = batchOutcome.items[idx]!;
    return {
      messageId: entry.messageId,
      maskedText: entry.maskedText,
      piiRedactedCount: entry.piiRedactedCount,
      injectionSignals: entry.injectionSignals,
      extraction: item.extraction,
      raw_extraction: item.rawExtraction,
      prioritization: item.prioritization,
      audit: item.audit,
      dedupe: item.dedupe,
      cluster_audit: item.clusterAudit,
      final_urgency: item.finalUrgency,
    };
  });

  let geminiCount = 0;
  let fallbackCount = 0;
  let prioritizerGemini = 0;
  let prioritizerFallback = 0;
  let prioritizerRealFallback = 0;
  let auditorGeminiPlusRules = 0;
  let auditorRulesOnly = 0;
  let auditorRulesOnlyFallback = 0;
  let deduperDeterministic = 0;
  let deduperGemini = 0;
  let deduperFallback = 0;
  let failedCount = 0;

  for (const item of results) {
    if ("error" in item) {
      failedCount += 1;
      continue;
    }

    if (item.extraction.extraction_mode === "gemini") {
      geminiCount += 1;
    } else {
      fallbackCount += 1;
    }

    if (item.prioritization?.prioritizer_mode === "gemini") {
      prioritizerGemini += 1;
    } else {
      prioritizerFallback += 1;
      if (item.prioritization?.fallback_reason !== "QUARANTINE_RECOMPUTE") {
        prioritizerRealFallback += 1;
      }
    }

    const aMode = item.audit?.auditor_mode ?? "rules_only";
    if (aMode === "gemini_plus_rules") {
      auditorGeminiPlusRules += 1;
    } else if (aMode === "rules_only_fallback") {
      auditorRulesOnlyFallback += 1;
    } else {
      auditorRulesOnly += 1;
    }

    const dMode = item.dedupe?.deduper_mode ?? "deterministic";
    if (dMode === "gemini") {
      deduperGemini += 1;
    } else if (dMode === "fallback") {
      deduperFallback += 1;
    } else {
      deduperDeterministic += 1;
    }
  }

  const plannerFallback =
    batchOutcome.plannerSummary.planner_mode === "fallback" &&
    batchOutcome.plannerSummary.fallback_reason !== null;

  const model = getGeminiModelName();
  const fallbackUsed =
    fallbackCount > 0 ||
    prioritizerRealFallback > 0 ||
    auditorRulesOnlyFallback > 0 ||
    deduperFallback > 0 ||
    plannerFallback;

  logger.info("triage_batch_completed", {
    requestId,
    batchSize: messages.length,
    existingClustersCount: existing_clusters.length,
    geminiCount,
    fallbackCount,
    prioritizerGemini,
    prioritizerFallback,
    auditorGeminiPlusRules,
    auditorRulesOnly,
    auditorRulesOnlyFallback,
    deduperDeterministic,
    deduperGemini,
    deduperFallback,
    plannerMode: batchOutcome.plannerSummary.planner_mode,
    plannerClusterCount: batchOutcome.plannerSummary.cluster_count,
    failedCount,
    latencyMs: Date.now() - startedAt,
    model,
  });

  return NextResponse.json(
    {
      results,
      promptVersion: extractorPromptVersion,
      model,
      fallback_used: fallbackUsed,
      summary: {
        gemini: geminiCount,
        fallback: fallbackCount,
      },
      prioritizer_summary: {
        gemini: prioritizerGemini,
        fallback: prioritizerFallback,
      },
      auditor_summary: {
        gemini_plus_rules: auditorGeminiPlusRules,
        rules_only: auditorRulesOnly,
        rules_only_fallback: auditorRulesOnlyFallback,
      },
      deduper_summary: {
        deterministic: deduperDeterministic,
        gemini: deduperGemini,
        fallback: deduperFallback,
      },
      plans: batchOutcome.plans,
      planner_summary: batchOutcome.plannerSummary,
      plan_audit: batchOutcome.planAudit,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
  } catch (err) {
    logger.error("triage_unhandled_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorJson(
      500,
      "INTERNAL_ERROR",
      "Unable to process triage request right now."
    );
  }
}
