import "server-only";
import { ApiError, GoogleGenAI, type Schema } from "@google/genai";
import { logger } from "@/lib/logger";
import { consumeGlobalGeminiQuota } from "@/lib/rate-limit";

export type GeminiErrorCode =
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "GLOBAL_CAP"
  | "NETWORK"
  | "INVALID_JSON"
  | "MISSING_KEY";

export function mapGeminiErrorToFallbackReason(err: GeminiError): string {
  switch (err.code) {
    case "MISSING_KEY":
      return "GEMINI_NO_KEY";
    case "TIMEOUT":
      return "GEMINI_TIMEOUT";
    case "RATE_LIMITED":
      return "GEMINI_RATE_LIMITED";
    case "GLOBAL_CAP":
      return "GLOBAL_QUOTA_SOFT_CAP";
    case "INVALID_JSON":
      return "GEMINI_INVALID_OUTPUT";
    case "NETWORK":
      return err.httpStatus === 503 ? "GEMINI_503" : "GEMINI_NETWORK";
  }
}

export class GeminiError extends Error {
  readonly code: GeminiErrorCode;
  readonly httpStatus?: number;

  constructor(code: GeminiErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.name = "GeminiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface GenerateStructuredParams {
  systemPrompt: string;
  userContent: string;
  responseSchema: Schema;
  timeoutMs?: number;
  retryDelayMs?: number;
}

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAY_MS = 1000;

export function getGeminiModelName(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  return configured && configured.length > 0
    ? configured
    : DEFAULT_GEMINI_MODEL;
}

export function getGeminiTimeoutMs(): number {
  const raw = process.env.GEMINI_TIMEOUT_MS?.trim();
  if (!raw) {
    return DEFAULT_TIMEOUT_MS;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

function extractHttpStatus(err: unknown): number | undefined {
  if (err instanceof ApiError && Number.isFinite(err.status)) {
    return err.status;
  }
  if (typeof err === "object" && err !== null && "status" in err) {
    const num = Number((err as { status?: unknown }).status);
    if (Number.isFinite(num)) {
      return num;
    }
  }
  return undefined;
}

function mapUnknownErrorToGeminiError(err: unknown): GeminiError {
  if (err instanceof GeminiError) {
    return err;
  }

  if (err instanceof Error && err.name === "AbortError") {
    return new GeminiError("TIMEOUT", "Gemini request timed out.");
  }

  const httpStatus = extractHttpStatus(err);

  if (httpStatus === 429) {
    return new GeminiError(
      "RATE_LIMITED",
      "Gemini rate limit exceeded.",
      429
    );
  }
  if (httpStatus === 408 || httpStatus === 504) {
    return new GeminiError("TIMEOUT", "Gemini upstream timeout.", httpStatus);
  }

  return new GeminiError("NETWORK", "Gemini request failed.", httpStatus);
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSingleAttempt<T>(
  ai: GoogleGenAI,
  model: string,
  systemPrompt: string,
  userContent: string,
  responseSchema: Schema,
  timeoutMs: number
): Promise<T> {
  const startedAt = Date.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new GeminiError("TIMEOUT", "Gemini request timed out."));
    }, timeoutMs);
  });

  try {
    const generationPromise = ai.models.generateContent({
      model,
      contents: userContent,
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.1,
        abortSignal: controller.signal,
      },
    });
    generationPromise.catch(() => undefined);

    const response = await Promise.race([generationPromise, timeoutPromise]);
    const rawText = response?.text;

    if (typeof rawText !== "string" || rawText.trim().length === 0) {
      throw new GeminiError("INVALID_JSON", "Gemini returned empty output.");
    }

    try {
      const parsed = JSON.parse(rawText) as T;
      logger.info("gemini_structured_success", {
        model,
        latencyMs: Date.now() - startedAt,
      });
      return parsed;
    } catch {
      throw new GeminiError("INVALID_JSON", "Gemini returned invalid JSON.");
    }
  } catch (err) {
    const mapped = mapUnknownErrorToGeminiError(err);
    logger.warn("gemini_structured_failure", {
      model,
      errorCode: mapped.code,
      httpStatus: mapped.httpStatus,
      latencyMs: Date.now() - startedAt,
    });
    throw mapped;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function generateStructured<T = unknown>({
  systemPrompt,
  userContent,
  responseSchema,
  timeoutMs,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
}: GenerateStructuredParams): Promise<T> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiError(
      "MISSING_KEY",
      "Server GEMINI_API_KEY is not configured."
    );
  }

  const model = getGeminiModelName();
  const quota = consumeGlobalGeminiQuota();
  if (!quota.allowed) {
    logger.warn("gemini_global_cap_reached", {
      model,
      limit: quota.limit,
      retryAfterSeconds: quota.retryAfterSeconds,
    });
    throw new GeminiError(
      "GLOBAL_CAP",
      "Global Gemini call soft cap reached for this server instance."
    );
  }

  const resolvedTimeout = timeoutMs ?? getGeminiTimeoutMs();
  const ai = new GoogleGenAI({ apiKey });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await runSingleAttempt<T>(
        ai,
        model,
        systemPrompt,
        userContent,
        responseSchema,
        resolvedTimeout
      );
    } catch (err) {
      const mapped = mapUnknownErrorToGeminiError(err);
      const shouldRetry = attempt === 0 && mapped.code === "NETWORK";

      if (shouldRetry) {
        logger.warn("gemini_structured_retry", {
          model,
          httpStatus: mapped.httpStatus,
          delayMs: retryDelayMs,
        });
        await sleep(retryDelayMs);
        continue;
      }

      throw mapped;
    }
  }

  throw new GeminiError("NETWORK", "Gemini request failed.");
}
