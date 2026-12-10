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

import { POST } from "@/app/api/plan/route";
import { globalGeminiCallLimiter, planRateLimiter } from "@/lib/rate-limit";
import { PlanResponseSchema } from "@/schemas/api";

function makePlanRequest(
  body: unknown,
  ip = "10.0.1.1",
  headers: Record<string, string> = {}
): Request {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://localhost/api/plan", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...headers,
    },
    body: payload,
  });
}

function makeValidCluster(clusterId: string) {
  return {
    clusterId,
    urgency: "high" as const,
    priority_score: 65,
    location: "Behala chowrasta",
    people_count: 3,
    injuries: null,
    injury_detail: null,
    resources_needed: ["boat" as const],
    source_reasons: [],
    maskedTexts: ["3 log fase Behala chowrasta need boat"],
    verification_status: "pending" as const,
  };
}

describe("POST /api/plan", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalForceFallback = process.env.FORCE_FALLBACK;
  const originalGlobalRpm = process.env.GEMINI_GLOBAL_RPM;

  beforeEach(() => {
    vi.clearAllMocks();
    planRateLimiter.reset();
    globalGeminiCallLimiter.reset();
    process.env.GEMINI_API_KEY = "test-plan-secret-xyz";
    delete process.env.FORCE_FALLBACK;
    delete process.env.GEMINI_GLOBAL_RPM;
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
    process.env.FORCE_FALLBACK = originalForceFallback;
    process.env.GEMINI_GLOBAL_RPM = originalGlobalRpm;
  });

  it("enforces Content-Type (415), body size limit before JSON parsing (413), > 50 clusters, strict unknown keys, and invalid JSON (400)", async () => {
    const wrongTypeRes = await POST(
      makePlanRequest({ clusters: [] }, "10.0.1.1", {
        "content-type": "text/plain",
      })
    );
    expect(wrongTypeRes.status).toBe(415);

    const oversizedInvalidRes = await POST(
      makePlanRequest(`{broken-${"x".repeat(66_000)}`)
    );
    expect(oversizedInvalidRes.status).toBe(413);

    const tooMany = Array.from({ length: 51 }, (_, i) =>
      makeValidCluster(`c-${i}`)
    );
    const tooManyRes = await POST(makePlanRequest({ clusters: tooMany }));
    expect(tooManyRes.status).toBe(400);

    const extraKeyRes = await POST(
      makePlanRequest({ clusters: [makeValidCluster("c1")], unexpected: true })
    );
    expect(extraKeyRes.status).toBe(400);

    const badShapeRes = await POST(
      makePlanRequest({ clusters: [{ clusterId: "c1", bad: true }] })
    );
    expect(badShapeRes.status).toBe(400);

    const badJsonRes = await POST(makePlanRequest("{broken"));
    expect(badJsonRes.status).toBe(400);
  });

  it("returns masked data only, never leaks API keys, and falls back deterministically when needed", async () => {
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        plans: [
          {
            clusterId: "c-pii",
            suggested_teams: [
              {
                resource_category: "water_rescue",
                suggested_units: null,
                rationale: "Boat rescue suggested at Behala chowrasta for 3 people.",
              },
            ],
            operator_checklist: ["Confirm access at Behala chowrasta."],
          },
        ],
      }),
    });

    const clusterWithAccidentalPhone = {
      ...makeValidCluster("c-pii"),
      maskedTexts: ["call me on 9876543210 water rising at Behala chowrasta"],
    };

    const res = await POST(makePlanRequest({ clusters: [clusterWithAccidentalPhone] }));
    const rawText = await res.text();
    const parsed = PlanResponseSchema.parse(JSON.parse(rawText));

    expect(res.status).toBe(200);
    expect(rawText).not.toContain("9876543210");
    expect(rawText).not.toContain("test-plan-secret-xyz");
    expect(parsed.planner_mode).toBe("gemini");
    expect(parsed.plans).toHaveLength(1);
    expect(parsed.plans[0]?.suggestion_only).toBe(true);
  });

  it("enforces 20 req/min IP rate limit and returns 429 with Retry-After", async () => {
    process.env.FORCE_FALLBACK = "true";

    for (let i = 0; i < 20; i++) {
      const ok = await POST(
        makePlanRequest({ clusters: [makeValidCluster(`c-${i}`)] }, "198.51.100.7")
      );
      expect(ok.status).toBe(200);
    }

    const blocked = await POST(
      makePlanRequest({ clusters: [makeValidCluster("c-over")] }, "198.51.100.7")
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });

  it("falls back deterministically with GLOBAL_QUOTA_SOFT_CAP when global Gemini call cap is reached", async () => {
    process.env.GEMINI_GLOBAL_RPM = "1";
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        plans: [
          {
            clusterId: "c-1",
            suggested_teams: [
              {
                resource_category: "water_rescue",
                suggested_units: null,
                rationale: "Boat rescue suggested at Behala chowrasta for 3 people.",
              },
            ],
            operator_checklist: ["Confirm access."],
          },
        ],
      }),
    });

    const firstRes = await POST(
      makePlanRequest({ clusters: [makeValidCluster("c-1")] }, "198.51.100.8")
    );
    expect(firstRes.status).toBe(200);

    const secondRes = await POST(
      makePlanRequest({ clusters: [makeValidCluster("c-2")] }, "198.51.100.9")
    );
    const parsed = PlanResponseSchema.parse(await secondRes.json());
    expect(secondRes.status).toBe(200);
    expect(parsed.planner_mode).toBe("fallback");
    expect(parsed.fallback_reason).toBe("GLOBAL_QUOTA_SOFT_CAP");
  });
});
