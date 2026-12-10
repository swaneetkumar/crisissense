import { maskPII } from "@/lib/pii";

export type LogLevel = "info" | "warn" | "error";

const FORBIDDEN_KEYS = new Set([
  "rawtext",
  "text",
  "message",
  "messages",
  "maskedtext",
  "wrappedtext",
  "raw",
  "content",
  "contents",
  "prompt",
  "systeminstruction",
  "rawoutput",
  "modeloutput",
  "rawmodeloutput",
  "response",
  "responsetext",
  "body",
  "payload",
  "clusters",
  "existing_clusters",
  "apikey",
  "gemini_api_key",
  "authorization",
  "token",
  "secret",
  "password",
  "key",
  "phone",
  "email",
  "aadhaar",
  "aadhar",
  "pan",
  "voterid",
  "vehiclenumber",
]);

const SECRET_VALUE_PATTERN =
  /AIza[0-9A-Za-z_-]{35}|\bAQ\.[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g;

function redactSecretsAndPii(value: string): string {
  let redacted = maskPII(value).maskedText.replace(
    SECRET_VALUE_PATTERN,
    "[REDACTED_SECRET]"
  );
  const configuredKey = process.env.GEMINI_API_KEY?.trim();
  if (configuredKey && configuredKey.length >= 6) {
    redacted = redacted.split(configuredKey).join("[REDACTED_SECRET]");
  }
  return redacted;
}

function sanitizeLogValue(key: string, value: unknown): unknown {
  if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
    return "[REDACTED_LOG_FIELD]";
  }

  if (typeof value === "string") {
    const masked = redactSecretsAndPii(value);
    return masked.length > 200 ? `${masked.slice(0, 197)}...` : masked;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeLogValue(key, item));
  }

  if (value && typeof value === "object") {
    const nested: Record<string, unknown> = {};
    for (const [childKey, childVal] of Object.entries(value)) {
      nested[childKey] = sanitizeLogValue(childKey, childVal);
    }
    return nested;
  }

  return value;
}

export function sanitizeLogMetadata(
  meta: Record<string, unknown> = {}
): Record<string, unknown> {
  const safeMeta: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    safeMeta[key] = sanitizeLogValue(key, value);
  }
  return safeMeta;
}

function writeLog(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event: maskPII(event).maskedText,
    meta: sanitizeLogMetadata(meta),
  };

  const serialized = JSON.stringify(payload);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}

export const logger = {
  info(event: string, meta?: Record<string, unknown>) {
    writeLog("info", event, meta);
  },
  warn(event: string, meta?: Record<string, unknown>) {
    writeLog("warn", event, meta);
  },
  error(event: string, meta?: Record<string, unknown>) {
    writeLog("error", event, meta);
  },
};
