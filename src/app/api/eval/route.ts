import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { runDeterministicEvaluation } from "@/agents/eval-runner";
import { apiErrorJson, readAndValidateJsonRequest } from "@/lib/api-guards";
import { EvalModeEnum, EvalResultsSchema } from "@/lib/eval-metrics";
import { logger } from "@/lib/logger";
import { evalRateLimiter, extractClientIp } from "@/lib/rate-limit";
import { MAX_REQUEST_BYTES } from "@/schemas/api";

const EVAL_POST_TIMEOUT_MS = 10_000;

const EvalPostRequestSchema = z
  .object({
    mode: EvalModeEnum,
  })
  .strict();

function getDefaultResultsPath(): string {
  return path.resolve(process.cwd(), "data", "eval-results.json");
}

/**
 * Returns the saved evaluation snapshot from `data/eval-results.json` (or a
 * clear no-snapshot response when no snapshot exists yet).
 */
export async function GET() {
  const resultsPath =
    process.env.EVAL_RESULTS_PATH?.trim() || getDefaultResultsPath();

  if (!fs.existsSync(resultsPath)) {
    return NextResponse.json(
      {
        has_snapshot: false,
        snapshot: null,
        message: "No evaluation snapshot saved yet.",
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const rawJson: unknown = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
    const parsed = EvalResultsSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json(
        {
          has_snapshot: false,
          snapshot: null,
          message: "No valid evaluation snapshot available yet.",
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        has_snapshot: true,
        snapshot: parsed.data,
        message: null,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      {
        has_snapshot: false,
        snapshot: null,
        message: "No evaluation snapshot available yet.",
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * Re-runs deterministic evaluation on the server (no Gemini calls). Rejects
 * `{ mode: "live" }` from the browser with HTTP 400.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();

  try {
    const clientIp = extractClientIp(request.headers);
    const rateLimit = evalRateLimiter.check(clientIp);
    if (!rateLimit.allowed) {
      logger.warn("eval_rate_limited", { requestId });
      return apiErrorJson(
        429,
        "RATE_LIMITED",
        "Too many evaluation requests. Please try again shortly.",
        { "Retry-After": String(rateLimit.retryAfterSeconds) }
      );
    }

    const bodyCheck = await readAndValidateJsonRequest(
      request,
      EvalPostRequestSchema,
      MAX_REQUEST_BYTES,
      "Invalid evaluation request payload."
    );
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }

    if (bodyCheck.data.mode === "live") {
      return apiErrorJson(
        400,
        "LIVE_EVAL_CLI_ONLY",
        'Live evaluation can only run from the command line ("npm run eval -- --mode live").'
      );
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("EVAL_TIMEOUT"));
      }, EVAL_POST_TIMEOUT_MS);
    });

    const results = await Promise.race([
      runDeterministicEvaluation(),
      timeoutPromise,
    ]).finally(() => {
      if (timer) {
        clearTimeout(timer);
      }
    });

    logger.info("eval_deterministic_completed", {
      requestId,
      datasetSize: results.dataset_size,
      latencyMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      { results },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    logger.error("eval_unhandled_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorJson(
      500,
      "INTERNAL_ERROR",
      "Unable to complete deterministic evaluation right now."
    );
  }
}
