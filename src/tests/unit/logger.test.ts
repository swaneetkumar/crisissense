import { describe, expect, it, vi } from "vitest";
import { logger, sanitizeLogMetadata } from "@/lib/logger";

describe("logger", () => {
  it("redacts raw message fields and secrets from metadata", () => {
    const safe = sanitizeLogMetadata({
      messageId: "msg-1",
      rawText: "3 log fase hain Behala me",
      maskedText: "3 log fase hain",
      GEMINI_API_KEY: "secret-key-value",
      phone: "9876543210",
      nested: {
        message: "Amar bari te jol",
        note: "Contact 9876543210 or a@b.com",
      },
    });

    expect(safe.messageId).toBe("msg-1");
    expect(safe.rawText).toBe("[REDACTED_LOG_FIELD]");
    expect(safe.maskedText).toBe("[REDACTED_LOG_FIELD]");
    expect(safe.GEMINI_API_KEY).toBe("[REDACTED_LOG_FIELD]");
    expect(safe.phone).toBe("[REDACTED_LOG_FIELD]");
    expect((safe.nested as Record<string, unknown>).message).toBe(
      "[REDACTED_LOG_FIELD]"
    );
    expect((safe.nested as Record<string, unknown>).note).toBe(
      "Contact [REDACTED_PHONE] or [REDACTED_EMAIL]"
    );
  });

  it("writes structured JSON without raw text", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    logger.info("triage_received", {
      requestId: "req-123",
      message: "secret citizen text",
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const logged = String(spy.mock.calls[0]?.[0]);
    expect(logged).toContain("triage_received");
    expect(logged).not.toContain("secret citizen text");
    spy.mockRestore();
  });

  it("redacts full model output fields and any embedded secret token or env key value", () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const mockSecret = ["mock", "env", "secret", "value", "for", "logger"].join("-");
    process.env.GEMINI_API_KEY = mockSecret;
    try {
      const fakeGoogleKey = ["AIza", "SyB1234567890abcdef", "GHIJKLMNOPQRSTUVWX"].join("");
      const safe = sanitizeLogMetadata({
        rawOutput: '{"reason":"citizen raw text"}',
        modelOutput: { location: "Garia" },
        note: `error near ${fakeGoogleKey} and ${mockSecret}`,
      });

      expect(safe.rawOutput).toBe("[REDACTED_LOG_FIELD]");
      expect(safe.modelOutput).toBe("[REDACTED_LOG_FIELD]");
      expect(safe.note).not.toContain(fakeGoogleKey);
      expect(safe.note).not.toContain(mockSecret);
      expect(safe.note).toContain("[REDACTED_SECRET]");
    } finally {
      process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
