import { describe, expect, it } from "vitest";
import {
  AuditorModelOutputSchema,
  AuditorOutputSchema,
  DeduperModelOutputSchema,
  DeduperOutputSchema,
  ExtractorModelOutputSchema,
  ExtractorOutputSchema,
  PlannerModelBatchOutputSchema,
  PlannerOutputSchema,
  PrioritizerModelOutputSchema,
  PrioritizerOutputSchema,
} from "@/schemas/agents";

const baseModelPayload = {
  language: "hindi",
  location: "Behala chowrasta",
  people_count: 3,
  injuries: null,
  injury_detail: null,
  resources_needed: ["rescue_team"],
  urgency: "high",
  confidence: 0.9,
  reason: "3 people trapped by water at Behala chowrasta.",
  evidence_quotes: [
    { field: "location", quote: "Behala chowrasta" },
    { field: "people_count", quote: "3 log" },
  ],
};

describe("Extractor schemas", () => {
  it("converts '', 'unknown', 'N/A', 'null', 'none' into null for nullable fields", () => {
    const parsed = ExtractorModelOutputSchema.parse({
      ...baseModelPayload,
      location: "unknown",
      people_count: "N/A",
      injuries: "null",
      injury_detail: "",
    });

    expect(parsed.location).toBeNull();
    expect(parsed.people_count).toBeNull();
    expect(parsed.injuries).toBeNull();
    expect(parsed.injury_detail).toBeNull();

    const full = ExtractorOutputSchema.parse({
      ...parsed,
      messageId: "550e8400-e29b-41d4-a716-446655440000",
      extraction_mode: "gemini",
      fallback_reason: "none",
    });
    expect(full.fallback_reason).toBeNull();
  });

  it("rejects out-of-range confidence and unknown enum values", () => {
    expect(() =>
      ExtractorModelOutputSchema.parse({
        ...baseModelPayload,
        confidence: 1.5,
      })
    ).toThrow();

    expect(() =>
      ExtractorModelOutputSchema.parse({
        ...baseModelPayload,
        confidence: -0.1,
      })
    ).toThrow();

    expect(() =>
      ExtractorModelOutputSchema.parse({
        ...baseModelPayload,
        language: "french",
      })
    ).toThrow();

    expect(() =>
      ExtractorModelOutputSchema.parse({
        ...baseModelPayload,
        resources_needed: ["helicopter"],
      })
    ).toThrow();

    expect(() =>
      ExtractorModelOutputSchema.parse({
        ...baseModelPayload,
        urgency: "apocalyptic",
      })
    ).toThrow();

    expect(() =>
      ExtractorModelOutputSchema.parse({
        ...baseModelPayload,
        people_count: 0,
      })
    ).toThrow();
  });

  it("strips unexpected unknown keys across all 5 agent model and final output schemas", () => {
    const extModel = ExtractorModelOutputSchema.parse({
      ...baseModelPayload,
      injectedField: "<script>alert(1)</script>",
    }) as Record<string, unknown>;
    expect("injectedField" in extModel).toBe(false);

    const extOut = ExtractorOutputSchema.parse({
      ...extModel,
      messageId: "550e8400-e29b-41d4-a716-446655440000",
      extraction_mode: "gemini",
      fallback_reason: null,
      unexpectedAdmin: true,
    }) as Record<string, unknown>;
    expect("unexpectedAdmin" in extOut).toBe(false);

    const priModel = PrioritizerModelOutputSchema.parse({
      urgency: "high",
      priority_score: 65,
      priority_factors: ["trapped"],
      priority_reason: "3 people trapped",
      suspected_prank_or_injection: false,
      extraExec: "unexpected-exec-payload",
    }) as Record<string, unknown>;
    expect("extraExec" in priModel).toBe(false);

    const priOut = PrioritizerOutputSchema.parse({
      ...priModel,
      messageId: "550e8400-e29b-41d4-a716-446655440000",
      prioritizer_mode: "gemini",
      fallback_reason: null,
      extraUrl: "javascript:alert(1)",
    }) as Record<string, unknown>;
    expect("extraUrl" in priOut).toBe(false);

    const audModel = AuditorModelOutputSchema.parse({
      verdict: "pass",
      additional_flags: [],
      audit_notes: "Grounded",
      evilKey: "x",
    }) as Record<string, unknown>;
    expect("evilKey" in audModel).toBe(false);

    const audOut = AuditorOutputSchema.parse({
      messageId: "550e8400-e29b-41d4-a716-446655440000",
      verdict: "pass",
      hallucination_flags: [],
      quarantined_fields: [],
      quarantine_details: [],
      invariant_violations: [],
      needs_human_verification: false,
      verification_reasons: [],
      audit_notes: "Grounded",
      auditor_mode: "rules_only",
      fallback_reason: null,
      evilKey: "x",
    }) as Record<string, unknown>;
    expect("evilKey" in audOut).toBe(false);

    const dedModel = DeduperModelOutputSchema.parse({
      same_incident: false,
      confidence: 0.2,
      reason: "Different places",
      evilKey: "x",
    }) as Record<string, unknown>;
    expect("evilKey" in dedModel).toBe(false);

    const dedOut = DeduperOutputSchema.parse({
      messageId: "550e8400-e29b-41d4-a716-446655440000",
      decision: "new_cluster",
      target_cluster_id: null,
      matched_on_location: null,
      similarity_score: 0.1,
      location_similarity: 0.1,
      merge_blocked_reason: null,
      dedupe_reason: "Separate cluster",
      deduper_mode: "deterministic",
      fallback_reason: null,
      evilKey: "x",
    }) as Record<string, unknown>;
    expect("evilKey" in dedOut).toBe(false);

    const planModel = PlannerModelBatchOutputSchema.parse({
      plans: [
        {
          clusterId: "c-1",
          suggested_teams: [
            {
              resource_category: "medical",
              suggested_units: null,
              rationale: "Medical aid needed.",
              hackedFlag: true,
            },
          ],
          operator_checklist: ["Verify location."],
          extraTop: "drop",
        },
      ],
      unknownRoot: 123,
    }) as Record<string, unknown>;
    expect("unknownRoot" in planModel).toBe(false);

    const planOut = PlannerOutputSchema.parse({
      clusterId: "c-1",
      suggestion_only: true,
      suggested_teams: [],
      operator_checklist: [],
      requires_verification_first: true,
      verification_blockers: [],
      planner_mode: "fallback",
      fallback_reason: null,
      auto_dispatch: true,
    }) as Record<string, unknown>;
    expect("auto_dispatch" in planOut).toBe(false);
  });
});
