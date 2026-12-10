import "server-only";
import { fallbackExtract } from "@/lib/fallback";
import {
  GeminiError,
  generateStructured,
  mapGeminiErrorToFallbackReason,
} from "@/lib/gemini";
import { logger } from "@/lib/logger";
import { normalizeDisplayLocation } from "@/lib/normalize";
import {
  buildUserPrompt,
  extractorResponseSchema,
  systemPrompt,
} from "@/prompts/extractor.v1";
import {
  ExtractorInputSchema,
  ExtractorModelOutputSchema,
  ExtractorOutputSchema,
  type ExtractorInput,
  type ExtractorOutput,
} from "@/schemas/agents";

export type ExtractionErrorCode = "INVALID_INPUT" | "EXTRACTION_FAILED";

export class ExtractionError extends Error {
  readonly code: ExtractionErrorCode;
  readonly messageId: string;

  constructor(code: ExtractionErrorCode, messageId: string) {
    super(`Extraction failed (${code}) for message ${messageId}`);
    this.name = "ExtractionError";
    this.code = code;
    this.messageId = messageId;
  }
}

export interface ExtractMessageOptions {
  retryDelayMs?: number;
  forceFallback?: boolean;
}

export async function extractMessage(
  input: ExtractorInput,
  options: ExtractMessageOptions = {}
): Promise<ExtractorOutput> {
  const parsedInput = ExtractorInputSchema.safeParse(input);
  if (!parsedInput.success) {
    const rawId =
      typeof input === "object" &&
      input !== null &&
      "messageId" in input &&
      typeof (input as { messageId?: unknown }).messageId === "string"
        ? (input as { messageId: string }).messageId
        : "unknown";
    throw new ExtractionError("INVALID_INPUT", rawId);
  }

  const validInput = parsedInput.data;

  if (
    options.forceFallback ||
    process.env.FORCE_FALLBACK?.trim().toLowerCase() === "true"
  ) {
    logger.info("extractor_forced_fallback", {
      messageId: validInput.messageId,
    });
    return fallbackExtract(validInput, "FORCED");
  }

  const userContent = buildUserPrompt(validInput.maskedText);

  let rawModelOutput: unknown;
  try {
    rawModelOutput = await generateStructured({
      systemPrompt,
      userContent,
      responseSchema: extractorResponseSchema,
      retryDelayMs: options.retryDelayMs,
    });
  } catch (err) {
    const reason =
      err instanceof GeminiError
        ? mapGeminiErrorToFallbackReason(err)
        : "GEMINI_NETWORK";
    logger.warn("extractor_fallback_engaged", {
      messageId: validInput.messageId,
      fallbackReason: reason,
    });
    return fallbackExtract(validInput, reason);
  }

  const parsedModel = ExtractorModelOutputSchema.safeParse(rawModelOutput);
  if (!parsedModel.success) {
    logger.warn("extractor_zod_validation_failed", {
      messageId: validInput.messageId,
      issueCount: parsedModel.error.issues.length,
    });
    return fallbackExtract(validInput, "GEMINI_INVALID_OUTPUT");
  }

  const modelData = parsedModel.data;
  const cleanedLocation = normalizeDisplayLocation(
    modelData.location,
    validInput.maskedText
  );
  const clampedConfidence =
    validInput.injectionSignals.length > 0
      ? Math.min(modelData.confidence, 0.3)
      : modelData.confidence;

  const finalOutput = ExtractorOutputSchema.safeParse({
    ...modelData,
    location: cleanedLocation,
    confidence: clampedConfidence,
    messageId: validInput.messageId,
    extraction_mode: "gemini",
    fallback_reason: null,
  });

  if (!finalOutput.success) {
    logger.warn("extractor_output_validation_failed", {
      messageId: validInput.messageId,
    });
    return fallbackExtract(validInput, "GEMINI_INVALID_OUTPUT");
  }

  return finalOutput.data;
}
