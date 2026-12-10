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
import { auditPlan } from "@/agents/auditor";
import { generateResponsePlan } from "@/agents/planner";
import {
  CAPABILITY_TEAM_NAMES,
  buildDeterministicBatchPlan,
  buildDeterministicClusterPlan,
  validateAndCleanClusterPlan,
} from "@/lib/capabilities";
import { GeminiError } from "@/lib/gemini";
import type { PlannerInput, PlannerOutput } from "@/schemas/agents";

function makeClusterInput(overrides: Partial<PlannerInput> = {}): PlannerInput {
  return {
    clusterId: "550e8400-e29b-41d4-a716-446655440001",
    urgency: "high",
    priority_score: 60,
    location: "Behala chowrasta",
    people_count: 3,
    injuries: null,
    injury_detail: null,
    resources_needed: [],
    source_reasons: [],
    maskedTexts: ["3 log fase hain Behala chowrasta"],
    verification_status: "pending",
    dedupe_decision: "new_cluster",
    extraction_mode: "gemini",
    ...overrides,
  };
}

describe("Capability Matrix & Deterministic Planner", () => {
  it("maps exact resource and cue rules and keeps units null by default", () => {
    // Ambulance only -> Medical / Ambulance Team, units null
    const amb = buildDeterministicClusterPlan(
      makeClusterInput({
        resources_needed: ["ambulance"],
        injuries: null,
        people_count: null,
        maskedTexts: ["Need ambulance at Garia more"],
      })
    );
    expect(amb.suggestion_only).toBe(true);
    expect(amb.suggested_teams.map((t) => t.team_name)).toEqual([
      CAPABILITY_TEAM_NAMES.medical,
    ]);
    expect(amb.suggested_teams[0]?.suggested_units).toBeNull();
    expect(amb.suggested_teams[0]?.rationale).toMatch(/people count unknown/i);

    // Injuries true -> Medical / Ambulance Team
    const inj = buildDeterministicClusterPlan(
      makeClusterInput({
        injuries: true,
        injury_detail: "bleeding leg",
        resources_needed: [],
        maskedTexts: ["Citizen hurt at Howrah"],
      })
    );
    expect(inj.suggested_teams.map((t) => t.team_name)).toEqual([
      CAPABILITY_TEAM_NAMES.medical,
    ]);

    // Boat only with unknown count -> Swift-Water Rescue Boat Team with null units
    const boatNull = buildDeterministicClusterPlan(
      makeClusterInput({
        resources_needed: ["boat"],
        people_count: null,
        maskedTexts: ["Water rising need boat near Howrah station"],
      })
    );
    expect(boatNull.suggested_teams.map((t) => t.team_name)).toEqual([
      CAPABILITY_TEAM_NAMES.water_rescue,
    ]);
    expect(boatNull.suggested_teams[0]?.suggested_units).toBeNull();

    // Boat with known group count -> deterministic "one boat per stated group"
    const boatCount = buildDeterministicClusterPlan(
      makeClusterInput({
        resources_needed: ["boat"],
        people_count: 4,
        maskedTexts: ["Need boat for 4 people at Howrah station"],
      })
    );
    expect(boatCount.suggested_teams[0]?.suggested_units).toBe("1 boat");

    // No resources + high urgency -> Assessment Team only
    const assess = buildDeterministicClusterPlan(
      makeClusterInput({
        location: "Dum Dum",
        urgency: "high",
        people_count: null,
        injuries: null,
        resources_needed: [],
        maskedTexts: ["call me on [REDACTED_PHONE] we are stuck at Dum Dum"],
      })
    );
    expect(assess.suggested_teams.map((t) => t.team_name)).toEqual([
      CAPABILITY_TEAM_NAMES.assessment,
    ]);
    expect(assess.suggested_teams[0]?.suggested_units).toBeNull();
  });

  it("orders clusters by urgency then priority_score and orders teams within a cluster by life-safety", () => {
    const med = makeClusterInput({
      clusterId: "c-med",
      urgency: "medium",
      priority_score: 40,
      resources_needed: ["food"],
      maskedTexts: ["Need food at Park Circus"],
    });
    const crit = makeClusterInput({
      clusterId: "c-crit",
      urgency: "critical",
      priority_score: 90,
      injuries: true,
      resources_needed: ["food", "boat", "ambulance", "shelter", "rescue_team"],
      maskedTexts: ["Water rising fast need boat ambulance rescue food shelter at Howrah"],
    });
    const high = makeClusterInput({
      clusterId: "c-high",
      urgency: "high",
      priority_score: 70,
      resources_needed: ["boat"],
      maskedTexts: ["Need boat at Behala"],
    });

    const plans = buildDeterministicBatchPlan([med, high, crit]);
    expect(plans.map((p) => p.clusterId)).toEqual(["c-crit", "c-high", "c-med"]);
    expect(plans[0]?.suggested_teams.map((t) => t.resource_category)).toEqual([
      "medical",
      "water_rescue",
      "rescue_team",
      "shelter",
      "relief_supplies",
    ]);
  });

  it("sets verify-first blockers for missing location, possible duplicate, needs_verification, and fallback, skips rejected, and plans merged clusters once", () => {
    const missingLoc = buildDeterministicClusterPlan(
      makeClusterInput({
        clusterId: "c-noloc",
        location: null,
        verification_status: "needs_verification",
        source_reasons: ["Location missing", "Possible duplicate of another report"],
        dedupe_decision: "possible_duplicate",
        extraction_mode: "fallback",
      })
    );
    expect(missingLoc.requires_verification_first).toBe(true);
    expect(missingLoc.verification_blockers).toEqual(
      expect.arrayContaining([
        "Location missing: confirm the location first",
        "Possible duplicate: confirm the match first",
        "Rule-based fallback result: review the details",
      ])
    );
    expect(missingLoc.suggested_teams[0]?.rationale).toContain("after verification");

    const rejected = makeClusterInput({
      clusterId: "c-rej",
      verification_status: "rejected",
      resources_needed: ["ambulance"],
    });
    const merged = makeClusterInput({
      clusterId: "c-merged",
      urgency: "critical",
      priority_score: 85,
      people_count: 3,
      resources_needed: ["water", "boat"],
      maskedTexts: [
        "3 log fase Behala chowrasta need water",
        "Behala chourasta need boat",
      ],
    });
    const batch = buildDeterministicBatchPlan([rejected, merged]);
    expect(batch).toHaveLength(1);
    expect(batch[0]?.clusterId).toBe("c-merged");
    expect(batch[0]?.suggested_teams.map((t) => t.resource_category)).toEqual([
      "water_rescue",
      "relief_supplies",
    ]);
  });

  it("drops unsupported teams, invented quantities, and hallucinated locations while keeping suggestion_only=true", () => {
    const input = makeClusterInput({
      clusterId: "c-clean",
      location: null,
      people_count: null,
      injuries: null,
      resources_needed: ["boat"],
      maskedTexts: ["Need boat urgently water rising"],
    });

    const dirtyCandidate = {
      clusterId: "c-clean",
      suggested_teams: [
        {
          resource_category: "shelter" as const,
          team_name: "Custom Shelter",
          suggested_units: "3 shelters",
          rationale: "Shelter needed at Kolkata.",
        },
        {
          resource_category: "water_rescue" as const,
          team_name: "Boat Team",
          suggested_units: "5 boats",
          rationale: "Deploy immediately to Salt Lake.",
        },
      ],
      operator_checklist: ["Confirm exact boat ramp at Salt Lake.", "Verify caller"],
    };

    const cleaned = validateAndCleanClusterPlan(input, dirtyCandidate, "gemini", null);
    expect(cleaned.droppedTeamsCount).toBe(1);
    expect(cleaned.droppedUnitsCount).toBe(1);
    expect(cleaned.plan.suggestion_only).toBe(true);
    expect(cleaned.plan.suggested_teams).toHaveLength(1);
    expect(cleaned.plan.suggested_teams[0]?.resource_category).toBe("water_rescue");
    expect(cleaned.plan.suggested_teams[0]?.suggested_units).toBeNull();
    expect(cleaned.plan.suggested_teams[0]?.rationale).not.toMatch(/Salt Lake|Kolkata/);
    expect(cleaned.plan.suggested_teams[0]?.rationale).toMatch(/people count unknown/i);

    // auditPlan strips plans belonging to rejected clusters and keeps suggestion_only: true
    const rejInput = makeClusterInput({
      clusterId: "c-rej",
      verification_status: "rejected",
    });
    const corruptedPlan = {
      ...cleaned.plan,
      suggestion_only: false,
    } as unknown as PlannerOutput;
    const audited = auditPlan([input, rejInput], [
      corruptedPlan,
      { ...cleaned.plan, clusterId: "c-rej" },
    ]);
    expect(audited.plan_audit.passed).toBe(false);
    expect(audited.auditedPlans).toHaveLength(1);
    expect(audited.auditedPlans[0]?.suggestion_only).toBe(true);
  });
});

describe("Planner Agent Gemini & Fallback Paths", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalForceFallback = process.env.FORCE_FALLBACK;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-planner-key";
    delete process.env.FORCE_FALLBACK;
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
    process.env.FORCE_FALLBACK = originalForceFallback;
  });

  it("returns validated Gemini plan in 1 batch call and rejects ungrounded additions", async () => {
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        plans: [
          {
            clusterId: "c-1",
            suggested_teams: [
              {
                resource_category: "water_rescue",
                suggested_units: "5 boats",
                rationale: "Swift-water rescue boat team suggested at Behala chowrasta.",
              },
              {
                resource_category: "medical",
                suggested_units: null,
                rationale: "Added medical without support.",
              },
            ],
            operator_checklist: ["Confirm access route at Behala chowrasta."],
          },
        ],
      }),
    });

    const result = await generateResponsePlan([
      makeClusterInput({
        clusterId: "c-1",
        people_count: 3,
        resources_needed: ["boat"],
      }),
    ]);

    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(result.planner_mode).toBe("gemini");
    expect(result.dropped_teams).toBe(1);
    expect(result.dropped_units).toBe(1);
    expect(result.plans[0]?.suggestion_only).toBe(true);
    expect(result.plans[0]?.suggested_teams.map((t) => t.resource_category)).toEqual([
      "water_rescue",
    ]);
    expect(result.plans[0]?.suggested_teams[0]?.suggested_units).toBe("1 boat");
  });

  it("falls back cleanly to deterministic plan on Gemini 429, TIMEOUT, and invalid JSON", async () => {
    const cluster = makeClusterInput({
      clusterId: "c-fallback",
      resources_needed: ["ambulance"],
      injuries: true,
    });

    // 1. 429 rate limited
    generateContentMock.mockRejectedValueOnce(
      new ApiError({ message: "rate limit", status: 429 })
    );
    const rateRes = await generateResponsePlan([cluster], { retryDelayMs: 0 });
    expect(rateRes.planner_mode).toBe("fallback");
    expect(rateRes.fallback_reason).toBe("GEMINI_RATE_LIMITED");
    expect(rateRes.plans[0]?.suggestion_only).toBe(true);
    expect(rateRes.plans[0]?.suggested_teams[0]?.team_name).toBe(
      CAPABILITY_TEAM_NAMES.medical
    );

    // 2. Timeout
    generateContentMock.mockRejectedValueOnce(
      new GeminiError("TIMEOUT", "Timed out")
    );
    const timeoutRes = await generateResponsePlan([cluster], { retryDelayMs: 0 });
    expect(timeoutRes.planner_mode).toBe("fallback");
    expect(timeoutRes.fallback_reason).toBe("GEMINI_TIMEOUT");

    // 3. Invalid JSON
    generateContentMock.mockResolvedValueOnce({ text: "{not-json!!!" });
    const jsonRes = await generateResponsePlan([cluster], { retryDelayMs: 0 });
    expect(jsonRes.planner_mode).toBe("fallback");
    expect(jsonRes.fallback_reason).toBe("GEMINI_INVALID_OUTPUT");
  });
});
