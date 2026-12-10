import crypto from "node:crypto";
import { auditPlan } from "@/agents/auditor";
import { generateResponsePlan } from "@/agents/planner";
import { apiErrorJson, readAndValidateJsonRequest } from "@/lib/api-guards";
import { getGeminiModelName } from "@/lib/gemini";
import { logger } from "@/lib/logger";
import { maskPII } from "@/lib/pii";
import { extractClientIp, planRateLimiter } from "@/lib/rate-limit";
import { sanitizeCitizenMessage } from "@/lib/sanitize";
import type { PlannerInput } from "@/schemas/agents";
import { MAX_REQUEST_BYTES, PlanRequestSchema } from "@/schemas/api";
import { NextResponse } from "next/server";

function sanitizeClusterInput(cluster: PlannerInput): PlannerInput {
  const safeTexts = cluster.maskedTexts
    .map((txt) => sanitizeCitizenMessage(maskPII(txt).maskedText).sanitizedText)
    .filter((txt) => txt.length > 0);

  return {
    ...cluster,
    location: cluster.location
      ? sanitizeCitizenMessage(maskPII(cluster.location).maskedText).sanitizedText || null
      : null,
    injury_detail: cluster.injury_detail
      ? sanitizeCitizenMessage(maskPII(cluster.injury_detail).maskedText).sanitizedText || null
      : null,
    maskedTexts: safeTexts.length > 0 ? safeTexts : ["[Empty]"],
  };
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();

  try {
    const clientIp = extractClientIp(request.headers);
    const rateLimit = planRateLimiter.check(clientIp);
    if (!rateLimit.allowed) {
      logger.warn("plan_rate_limited", { requestId });
      return apiErrorJson(
        429,
        "RATE_LIMITED",
        "Too many plan requests. Please try again shortly.",
        { "Retry-After": String(rateLimit.retryAfterSeconds) }
      );
    }

    const bodyCheck = await readAndValidateJsonRequest(
      request,
      PlanRequestSchema,
      MAX_REQUEST_BYTES,
      "Invalid plan request payload."
    );
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }

    const safeClusters = bodyCheck.data.clusters.map(sanitizeClusterInput);
    const rawPlan = await generateResponsePlan(safeClusters);
    const { auditedPlans, plan_audit } = auditPlan(safeClusters, rawPlan.plans);

    const model = getGeminiModelName();
    logger.info("plan_batch_completed", {
      requestId,
      clusterCount: auditedPlans.length,
      plannerMode: rawPlan.planner_mode,
      fallbackReason: rawPlan.fallback_reason,
      auditPassed: plan_audit.passed,
      latencyMs: Date.now() - startedAt,
      model,
    });

    return NextResponse.json(
      {
        plans: auditedPlans,
        planner_mode: rawPlan.planner_mode,
        fallback_reason: rawPlan.fallback_reason,
        model,
        plan_audit,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    logger.error("plan_unhandled_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorJson(
      500,
      "INTERNAL_ERROR",
      "Unable to generate response plan right now."
    );
  }
}
