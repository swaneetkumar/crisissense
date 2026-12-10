import { NextResponse } from "next/server";
import type { z } from "zod";
import { maskPII } from "@/lib/pii";

export type ValidatedJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

export function apiErrorJson(
  status: number,
  error: string,
  message: string,
  extraHeaders: Record<string, string> = {},
  details?: Array<{ path: string; message: string }>
): NextResponse {
  return NextResponse.json(
    details ? { error, message, details } : { error, message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...extraHeaders,
      },
    }
  );
}

/**
 * Enforces Content-Type: application/json, byte-capped body reading before
 * JSON.parse (413), valid JSON syntax (400), and strict Zod validation (400).
 */
export async function readAndValidateJsonRequest<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema: TSchema,
  maxBytes: number,
  validationErrorMessage: string
): Promise<ValidatedJsonResult<z.infer<TSchema>>> {
  const rawContentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  const mimeType = rawContentType.split(";")[0]?.trim() ?? "";
  if (mimeType !== "application/json") {
    return {
      ok: false,
      response: apiErrorJson(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Content-Type must be application/json."
      ),
    };
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const trimmed = declaredLength.trim();
    const contentLength = Number(trimmed);
    if (
      trimmed.length === 0 ||
      !Number.isFinite(contentLength) ||
      contentLength < 0
    ) {
      return {
        ok: false,
        response: apiErrorJson(
          400,
          "INVALID_REQUEST",
          "Invalid Content-Length header."
        ),
      };
    }
    if (contentLength > maxBytes) {
      return {
        ok: false,
        response: apiErrorJson(
          413,
          "PAYLOAD_TOO_LARGE",
          "Request payload exceeds the maximum allowed size."
        ),
      };
    }
  }

  let rawBody = "";
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            void reader.cancel().catch(() => undefined);
            return {
              ok: false,
              response: apiErrorJson(
                413,
                "PAYLOAD_TOO_LARGE",
                "Request payload exceeds the maximum allowed size."
              ),
            };
          }
          chunks.push(value);
        }
      }
    } catch {
      return {
        ok: false,
        response: apiErrorJson(
          400,
          "INVALID_REQUEST",
          "Unable to read request body."
        ),
      };
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawBody = new TextDecoder("utf-8", { fatal: false }).decode(combined);
  } else {
    try {
      rawBody = await request.text();
    } catch {
      return {
        ok: false,
        response: apiErrorJson(
          400,
          "INVALID_REQUEST",
          "Unable to read request body."
        ),
      };
    }

    if (Buffer.byteLength(rawBody, "utf8") > maxBytes) {
      return {
        ok: false,
        response: apiErrorJson(
          413,
          "PAYLOAD_TOO_LARGE",
          "Request payload exceeds the maximum allowed size."
        ),
      };
    }
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return {
      ok: false,
      response: apiErrorJson(
        400,
        "INVALID_JSON",
        "Request body must be valid JSON."
      ),
    };
  }

  const parsedRequest = schema.safeParse(parsedJson);
  if (!parsedRequest.success) {
    return {
      ok: false,
      response: apiErrorJson(
        400,
        "VALIDATION_ERROR",
        validationErrorMessage,
        {},
        parsedRequest.error.issues.slice(0, 10).map((issue) => ({
          path: issue.path.join("."),
          message: maskPII(issue.message).maskedText.slice(0, 160),
        }))
      ),
    };
  }

  return { ok: true, data: parsedRequest.data };
}
