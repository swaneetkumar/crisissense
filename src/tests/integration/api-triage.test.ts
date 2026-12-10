import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateContentMock = vi.fn();

vi.mock("@google/genai", () => {
  class MockApiError extends Error {
    status: number;
    constructor(options: { message: string; status: number }) {
      super(options.message);
      this.status = options.status;
    }
  }

  class MockGoogleGenAI {
    models = {
      generateContent: generateContentMock,
    };
  }

  return {
    GoogleGenAI: MockGoogleGenAI,
    ApiError: MockApiError,
    Type: {
      OBJECT: "OBJECT",
      STRING: "STRING",
      INTEGER: "INTEGER",
      NUMBER: "NUMBER",
      BOOLEAN: "BOOLEAN",
      ARRAY: "ARRAY",
    },
  };
});

import { ApiError } from "@google/genai";
import { POST } from "@/app/api/triage/route";
import { DUPLICATE_DEMO_MESSAGES, SAMPLE_MESSAGES } from "@/data/sample-messages";
import { globalGeminiCallLimiter, triageRateLimiter } from "@/lib/rate-limit";
import {
  applyTriageResponseToReports,
  saveStoredState,
  STORAGE_KEY,
} from "@/lib/store";
import { TriageResponseSchema } from "@/schemas/api";

function makeRequest(
  body: unknown,
  ip = "10.0.0.1",
  headers: Record<string, string> = {}
): Request {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://localhost/api/triage", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...headers,
    },
    body: payload,
  });
}

describe("POST /api/triage", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  const originalForceFallback = process.env.FORCE_FALLBACK;
  const originalGlobalRpm = process.env.GEMINI_GLOBAL_RPM;

  beforeEach(() => {
    vi.clearAllMocks();
    triageRateLimiter.reset();
    globalGeminiCallLimiter.reset();
    process.env.GEMINI_API_KEY = "test-secret-key-xyz";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    delete process.env.FORCE_FALLBACK;
    delete process.env.GEMINI_GLOBAL_RPM;
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
    process.env.GEMINI_MODEL = originalModel;
    process.env.FORCE_FALLBACK = originalForceFallback;
    process.env.GEMINI_GLOBAL_RPM = originalGlobalRpm;
  });

  it("enforces Content-Type (415), body size before JSON.parse (413), strict Zod keys, batch and char caps (400)", async () => {
    const wrongTypeRes = await POST(
      makeRequest({ messages: ["help"] }, "10.0.0.1", {
        "content-type": "text/plain",
      })
    );
    expect(wrongTypeRes.status).toBe(415);

    const emptyRes = await POST(makeRequest({ messages: [] }));
    expect(emptyRes.status).toBe(400);

    const unknownKeyRes = await POST(
      makeRequest({ messages: ["help"], injectedExtra: true })
    );
    expect(unknownKeyRes.status).toBe(400);

    const longMessage = "a".repeat(1001);
    const longRes = await POST(makeRequest({ messages: [longMessage] }));
    expect(longRes.status).toBe(400);

    const tooMany = Array.from({ length: 26 }, (_, idx) => `help ${idx}`);
    const batchRes = await POST(makeRequest({ messages: tooMany }));
    expect(batchRes.status).toBe(400);

    // Invalid JSON exceeding MAX_REQUEST_BYTES must return 413 (enforced before JSON.parse)
    const oversizedInvalidJson = `{broken-${"p".repeat(66_000)}`;
    const oversizedRes = await POST(makeRequest(oversizedInvalidJson));
    expect(oversizedRes.status).toBe(413);

    // Declared huge Content-Length is rejected cleanly with 413
    const declaredHugeRes = await POST(
      makeRequest({ messages: ["help"] }, "10.0.0.1", {
        "content-length": "9999999",
      })
    );
    expect(declaredHugeRes.status).toBe(413);
  });

  it("masks PII so sample 10 phone number never appears in response and runs Prioritizer + Auditor + Planner", async () => {
    generateContentMock
      .mockResolvedValueOnce({
        text: JSON.stringify({
          language: "english",
          location: "Dum Dum",
          people_count: null,
          injuries: null,
          injury_detail: null,
          resources_needed: [],
          urgency: "high",
          confidence: 0.85,
          reason: "Citizen reports being stuck at Dum Dum.",
          evidence_quotes: [{ field: "location", quote: "Dum Dum" }],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          urgency: "high",
          priority_score: 55,
          priority_factors: ["Location stated: Dum Dum", "Citizen reports being stuck"],
          priority_reason: "Citizen stranded at Dum Dum without details on injuries or count.",
          suspected_prank_or_injection: false,
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          verdict: "pass",
          additional_flags: [],
          audit_notes: "Extracted fields accurately match the masked citizen message.",
        }),
      })
      .mockImplementationOnce(async ({ contents }: { contents: string }) => {
        const match = /"clusterId":"([^"]+)"/.exec(contents);
        const clusterId = match?.[1] ?? "missing-id";
        return {
          text: JSON.stringify({
            plans: [
              {
                clusterId,
                suggested_teams: [
                  {
                    resource_category: "assessment",
                    suggested_units: null,
                    rationale: "Field assessment suggested at Dum Dum; people count unknown.",
                  },
                ],
                operator_checklist: ["Confirm access and number of stranded people at Dum Dum."],
              },
            ],
          }),
        };
      });

    const response = await POST(
      makeRequest({
        messages: ["call me on 9876543210 we are stuck at Dum Dum"],
      })
    );
    const rawResponseText = await response.text();
    const json = TriageResponseSchema.parse(JSON.parse(rawResponseText));

    expect(response.status).toBe(200);
    expect(rawResponseText).not.toContain("9876543210");
    expect(json.results[0].maskedText).toContain("[REDACTED_PHONE]");
    expect(json.fallback_used).toBe(false);
    expect(json.summary).toEqual({ gemini: 1, fallback: 0 });
    expect(json.prioritizer_summary).toEqual({ gemini: 1, fallback: 0 });
    expect(json.auditor_summary).toEqual({
      gemini_plus_rules: 1,
      rules_only: 0,
      rules_only_fallback: 0,
    });
    expect(json.planner_summary?.planner_mode).toBe("gemini");
    expect(json.plans).toHaveLength(1);
    expect(json.plans?.[0]?.suggestion_only).toBe(true);
    const first = json.results[0];
    expect("error" in first).toBe(false);
    if (!("error" in first)) {
      expect(first.final_urgency).toBe("high");
      expect(first.prioritization?.priority_score).toBe(55);
      expect(first.audit?.verdict).toBe("pass");
    }
  });

  it("falls back per message without EXTRACTION_FAILED and caps concurrency at 2", async () => {
    let activeCount = 0;
    let maxActiveCount = 0;

    generateContentMock.mockImplementation(
      async ({ contents }: { contents: string }) => {
        activeCount += 1;
        maxActiveCount = Math.max(maxActiveCount, activeCount);
        await new Promise((resolve) => setTimeout(resolve, 15));
        activeCount -= 1;

        if (contents.includes("broken message")) {
          return { text: "{invalid" };
        }

        return {
          text: JSON.stringify({
            language: "english",
            location: null,
            people_count: null,
            injuries: null,
            injury_detail: null,
            resources_needed: [],
            urgency: "medium",
            confidence: 0.25,
            reason: "Vague distress call without details.",
            evidence_quotes: [{ field: "urgency", quote: "help!!!" }],
          }),
        };
      }
    );

    const response = await POST(
      makeRequest({
        messages: [
          "broken message",
          "help!!!",
          "help!!! 2",
          "help!!! 3",
          "help!!! 4",
        ],
      })
    );
    const json = TriageResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(json.results).toHaveLength(5);
    expect(json.results.every((item) => !("error" in item))).toBe(true);
    expect(json.fallback_used).toBe(true);
    expect(json.summary).toEqual({ gemini: 4, fallback: 1 });
    expect(maxActiveCount).toBeLessThanOrEqual(2);
  });

  it("returns HTTP 200 with 10 fallback results when every Gemini call fails", async () => {
    generateContentMock.mockRejectedValue(
      new ApiError({ message: "rate limited", status: 429 })
    );

    const response = await POST(makeRequest({ messages: [...SAMPLE_MESSAGES] }));
    const rawText = await response.text();
    const json = TriageResponseSchema.parse(JSON.parse(rawText));

    expect(response.status).toBe(200);
    expect(rawText).not.toContain("9876543210");
    expect(json.results).toHaveLength(10);
    expect(json.fallback_used).toBe(true);
    expect(json.summary).toEqual({ gemini: 0, fallback: 10 });
    expect(json.prioritizer_summary).toEqual({ gemini: 0, fallback: 10 });
    expect(json.auditor_summary).toBeDefined();
    for (const item of json.results) {
      expect("error" in item).toBe(false);
      if (!("error" in item)) {
        expect(item.extraction.extraction_mode).toBe("fallback");
        expect(item.extraction.fallback_reason).toBe("GEMINI_RATE_LIMITED");
        expect(item.prioritization?.prioritizer_mode).toBe("fallback");
        expect(item.audit).toBeDefined();
        expect(item.final_urgency).toBe(item.prioritization?.urgency);
      }
    }
  });

  it("quarantines hallucinated fields and deterministically recomputes priority via /api/triage", async () => {
    generateContentMock
      .mockResolvedValueOnce({
        text: JSON.stringify({
          language: "hindi",
          location: "Kolkata",
          people_count: 4,
          injuries: true,
          injury_detail: "injured",
          resources_needed: ["medical"],
          urgency: "critical",
          confidence: 0.85,
          reason: "4 injured in Kolkata.",
          evidence_quotes: [],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          urgency: "critical",
          priority_score: 88,
          priority_factors: ["4 people injured in Kolkata"],
          priority_reason: "Critical emergency in Kolkata.",
          suspected_prank_or_injection: false,
        }),
      });

    const response = await POST(
      makeRequest({ messages: ["bhai pani aa gaya"] })
    );
    const json = TriageResponseSchema.parse(await response.json());
    expect(response.status).toBe(200);
    const first = json.results[0];
    expect("error" in first).toBe(false);
    if (!("error" in first)) {
      expect(first.raw_extraction?.location).toBe("Kolkata");
      expect(first.extraction.location).toBeNull();
      expect(first.extraction.people_count).toBeNull();
      expect(first.extraction.injuries).toBeNull();
      expect(first.extraction.resources_needed).toEqual([]);
      expect(first.audit?.verdict).toBe("fail");
      expect(first.audit?.quarantined_fields).toEqual(
        expect.arrayContaining([
          "location",
          "people_count",
          "injuries",
          "resources_needed",
        ])
      );
      expect(first.final_urgency).toBe("low");
      expect(first.prioritization?.priority_score).toBe(15);
    }
  });

  it("skips Gemini when FORCE_FALLBACK=true across the 10 sample messages", async () => {
    process.env.FORCE_FALLBACK = "true";

    const response = await POST(makeRequest({ messages: [...SAMPLE_MESSAGES] }));
    const rawText = await response.text();
    const json = TriageResponseSchema.parse(JSON.parse(rawText));

    expect(response.status).toBe(200);
    expect(generateContentMock).toHaveBeenCalledTimes(0);
    expect(rawText).not.toContain("9876543210");
    expect(json.fallback_used).toBe(true);
    expect(json.summary).toEqual({ gemini: 0, fallback: 10 });
  });

  it("enforces 20 req/min IP rate limit and returns 429 with Retry-After", async () => {
    process.env.FORCE_FALLBACK = "true";

    for (let i = 0; i < 20; i++) {
      const okRes = await POST(makeRequest({ messages: ["help"] }, "192.0.2.55"));
      expect(okRes.status).toBe(200);
    }

    const blockedRes = await POST(
      makeRequest({ messages: ["help"] }, "192.0.2.55")
    );
    expect(blockedRes.status).toBe(429);
    expect(Number(blockedRes.headers.get("retry-after"))).toBeGreaterThanOrEqual(
      1
    );
  });

  it("falls back safely without leaking key when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;

    const response = await POST(makeRequest({ messages: ["help at Behala"] }));
    const rawText = await response.text();
    const json = TriageResponseSchema.parse(JSON.parse(rawText));

    expect(response.status).toBe(200);
    expect(json.fallback_used).toBe(true);
    expect(json.summary).toEqual({ gemini: 0, fallback: 1 });
    if (!("error" in json.results[0])) {
      expect(json.results[0].extraction.fallback_reason).toBe("GEMINI_NO_KEY");
    }
    expect(rawText).not.toContain("test-secret-key");
    expect(rawText).not.toContain("stack");
  });

  it("validates existing_clusters (rejects > 100 and bad shapes) and dedupes within a batch while blocking NO_LOCATION_EVIDENCE", async () => {
    const validCluster = {
      cluster_id: "550e8400-e29b-41d4-a716-446655449001",
      primary_report_id: "550e8400-e29b-41d4-a716-446655449001",
      member_report_ids: ["550e8400-e29b-41d4-a716-446655449001"],
      primary_masked_text: "Water rising at Behala",
      location: "Behala",
      urgency: "high",
      people_count: null,
      injuries: null,
      resources_needed: [],
      confidence: 0.85,
      receivedAt: "2026-12-05T10:00:00.000Z",
      verification_status: "pending",
    };

    const tooManyClusters = Array.from({ length: 101 }, (_, idx) => ({
      ...validCluster,
      cluster_id: `cluster-${idx}`,
    }));
    const tooManyRes = await POST(
      makeRequest({
        messages: ["help at Behala"],
        existing_clusters: tooManyClusters,
      })
    );
    expect(tooManyRes.status).toBe(400);

    const badShapeRes = await POST(
      makeRequest({
        messages: ["help at Behala"],
        existing_clusters: [{ cluster_id: "c1", bad: true }],
      })
    );
    expect(badShapeRes.status).toBe(400);

    // Run fallback batch across DUPLICATE_DEMO_MESSAGES (8 messages)
    process.env.FORCE_FALLBACK = "true";
    const batchRes = await POST(
      makeRequest({ messages: [...DUPLICATE_DEMO_MESSAGES] })
    );
    const rawText = await batchRes.text();
    const parsed = TriageResponseSchema.parse(JSON.parse(rawText));

    expect(batchRes.status).toBe(200);
    expect(rawText).not.toContain("9876543210");
    expect(rawText).not.toContain("test-secret-key");
    expect(parsed.results).toHaveLength(8);
    expect(parsed.deduper_summary).toBeDefined();

    // Behala #2 (index 1) merges deterministically with Behala #1 (index 0)
    const behala1 = parsed.results[0]!;
    const behala2 = parsed.results[1]!;
    if (!("error" in behala1) && !("error" in behala2)) {
      expect(behala1.dedupe?.decision).toBe("new_cluster");
      expect(behala2.dedupe?.decision).toBe("merged");
      expect(behala2.dedupe?.deduper_mode).toBe("deterministic");
      expect(behala2.dedupe?.target_cluster_id).toBe(behala1.messageId);
    }

    // Salt Lake #2 (index 3) lands in gray zone under FORCE_FALLBACK=true -> possible_duplicate targeting Salt Lake #1
    const salt1 = parsed.results[2]!;
    const salt2 = parsed.results[3]!;
    if (!("error" in salt1) && !("error" in salt2)) {
      expect(salt1.dedupe?.decision).toBe("new_cluster");
      expect(salt2.dedupe?.decision).toBe("possible_duplicate");
      expect(salt2.dedupe?.deduper_mode).toBe("fallback");
      expect(salt2.dedupe?.target_cluster_id).toBe(salt1.messageId);
    }

    // Both "help!!!" (index 4 and 5) have NO_LOCATION_EVIDENCE and never merge
    const help1 = parsed.results[4]!;
    const help2 = parsed.results[5]!;
    if (!("error" in help1) && !("error" in help2)) {
      expect(help1.dedupe?.decision).toBe("new_cluster");
      expect(help1.dedupe?.merge_blocked_reason).toBe("NO_LOCATION_EVIDENCE");
      expect(help2.dedupe?.decision).toBe("new_cluster");
      expect(help2.dedupe?.merge_blocked_reason).toBe("NO_LOCATION_EVIDENCE");
    }
  });

  it("masks phone, email, and Aadhaar BEFORE Gemini prompt, API response, logger, and localStorage", async () => {
    const rawPhone = "0091 98765-43210";
    const rawEmail = "victim.alert@example.org";
    const rawAadhaar = "2345 6789 0123";

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const storedItems = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => storedItems.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storedItems.set(k, v);
        },
        removeItem: (k: string) => {
          storedItems.delete(k);
        },
      },
    });

    try {
      generateContentMock
        .mockResolvedValueOnce({
          text: JSON.stringify({
            language: "english",
            location: "Behala",
            people_count: 2,
            injuries: null,
            injury_detail: null,
            resources_needed: ["boat"],
            urgency: "high",
            confidence: 0.9,
            reason: "2 people trapped at Behala needing a boat.",
            evidence_quotes: [{ field: "location", quote: "Behala" }],
          }),
        })
        .mockResolvedValueOnce({
          text: JSON.stringify({
            urgency: "high",
            priority_score: 60,
            priority_factors: ["Behala boat rescue"],
            priority_reason: "2 people stranded at Behala.",
            suspected_prank_or_injection: false,
          }),
        })
        .mockResolvedValueOnce({
          text: JSON.stringify({
            verdict: "pass",
            additional_flags: [],
            audit_notes: "Grounded.",
          }),
        })
        .mockImplementationOnce(async ({ contents }: { contents: string }) => {
          const match = /"clusterId":"([^"]+)"/.exec(contents);
          const clusterId = match?.[1] ?? "c-id";
          return {
            text: JSON.stringify({
              plans: [
                {
                  clusterId,
                  suggested_teams: [
                    {
                      resource_category: "water_rescue",
                      suggested_units: null,
                      rationale: "Boat support suggested at Behala for 2 people.",
                    },
                  ],
                  operator_checklist: ["Confirm access at Behala."],
                },
              ],
            }),
          };
        });

      const response = await POST(
        makeRequest({
          messages: [
            `2 people trapped at Behala need boat call ${rawPhone} mail ${rawEmail} ID ${rawAadhaar}`,
          ],
        })
      );
      const rawResponse = await response.text();
      const parsed = TriageResponseSchema.parse(JSON.parse(rawResponse));

      expect(response.status).toBe(200);
      expect(parsed.results[0]?.piiRedactedCount).toBe(3);

      // 1. Gemini received prompts must NEVER contain raw phone, email, or Aadhaar
      const allPrompts = generateContentMock.mock.calls
        .map((c) => JSON.stringify(c))
        .join("\n");
      expect(allPrompts).not.toContain(rawPhone);
      expect(allPrompts).not.toContain(rawEmail);
      expect(allPrompts).not.toContain(rawAadhaar);
      expect(allPrompts).toContain("[REDACTED_PHONE]");
      expect(allPrompts).toContain("[REDACTED_EMAIL]");
      expect(allPrompts).toContain("[REDACTED_ID]");

      // 2. HTTP API response must NEVER contain raw PII
      expect(rawResponse).not.toContain(rawPhone);
      expect(rawResponse).not.toContain(rawEmail);
      expect(rawResponse).not.toContain(rawAadhaar);

      // 3. Logger output must NEVER contain raw PII or raw citizen text
      const allLogs = [...infoSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls]
        .map((c) => c.join(" "))
        .join("\n");
      expect(allLogs).not.toContain(rawPhone);
      expect(allLogs).not.toContain(rawEmail);
      expect(allLogs).not.toContain(rawAadhaar);
      expect(allLogs).not.toContain("2 people trapped at Behala");

      // 4. Stored localStorage report must NEVER contain raw PII
      const batchState = applyTriageResponseToReports([], parsed);
      saveStoredState({
        version: 4,
        reports: batchState.reports,
        lastRunSummary: batchState.lastRunSummary,
        plans: batchState.plans,
        plannerSummary: batchState.plannerSummary,
      });
      const serializedStore = storedItems.get(STORAGE_KEY) ?? "";
      expect(serializedStore.length).toBeGreaterThan(20);
      expect(serializedStore).not.toContain(rawPhone);
      expect(serializedStore).not.toContain(rawEmail);
      expect(serializedStore).not.toContain(rawAadhaar);
    } finally {
      vi.unstubAllGlobals();
      infoSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("degrades to rule-based fallback with GLOBAL_QUOTA_SOFT_CAP when global Gemini RPM soft cap is reached", async () => {
    process.env.GEMINI_GLOBAL_RPM = "1";

    // First Gemini call (Extractor) succeeds; Prioritizer/Auditor/Planner hit global cap and degrade safely.
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        language: "english",
        location: "Garia more",
        people_count: 1,
        injuries: true,
        injury_detail: "bleeding",
        resources_needed: ["ambulance"],
        urgency: "critical",
        confidence: 0.9,
        reason: "1 injured person at Garia more.",
        evidence_quotes: [{ field: "location", quote: "Garia more" }],
      }),
    });

    const res = await POST(
      makeRequest({
        messages: ["1 injured person bleeding at Garia more need ambulance"],
      })
    );
    const json = TriageResponseSchema.parse(await res.json());

    expect(res.status).toBe(200);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(json.fallback_used).toBe(true);
    const first = json.results[0]!;
    if (!("error" in first)) {
      expect(first.prioritization?.fallback_reason).toBe("GLOBAL_QUOTA_SOFT_CAP");
      expect(first.audit?.fallback_reason).toBe("GLOBAL_QUOTA_SOFT_CAP");
    }
    expect(json.planner_summary?.planner_mode).toBe("fallback");
    expect(json.planner_summary?.fallback_reason).toBe("GLOBAL_QUOTA_SOFT_CAP");
  });
});
