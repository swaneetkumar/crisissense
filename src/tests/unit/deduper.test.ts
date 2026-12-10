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
import { assertNoNullLocationMerge, auditCluster } from "@/agents/auditor";
import { dedupeCandidate } from "@/agents/deduper";
import duplicateFixtures from "@/data/duplicates.json";
import { aggregateClusterMembers } from "@/lib/cluster";
import {
  canAttemptMerge,
  normalizeDisplayLocation,
  normalizeLocation,
} from "@/lib/normalize";
import {
  SIMILARITY_THRESHOLDS,
  evaluatePairSimilarity,
} from "@/lib/similarity";
import type { DeduperCandidate, ExistingClusterSummary } from "@/schemas/agents";

function toClusterSummary(raw: unknown): ExistingClusterSummary {
  return raw as ExistingClusterSummary;
}

function toCandidate(raw: unknown): DeduperCandidate {
  return raw as DeduperCandidate;
}

describe("Normalization & Hard NO_LOCATION_EVIDENCE Gate", () => {
  it("normalizes locations, canonicalizes spellings, removes filler words, and handles word order", () => {
    expect(normalizeLocation("Behala Chowrasta")).toBe("behala chowrasta");
    expect(normalizeLocation("Behala Chourasta ke paas")).toBe("behala chowrasta");
    expect(normalizeLocation("Behala chauraha near")).toBe("behala chowrasta");
    expect(normalizeLocation("Salt Lake Sec. 5")).toBe(
      normalizeLocation("sector 5 Salt Lake")
    );
    expect(normalizeLocation("Howrah Stn er kache")).toBe("howrah station");
    expect(normalizeLocation("Station Rd, opposite")).toBe("road station");
    expect(normalizeLocation("Salt Lake te pase")).toBe("lake salt");
    expect(normalizeLocation("N/A")).toBe("");
    expect(normalizeLocation("  unknown  ")).toBe("");
    expect(normalizeLocation(null)).toBe("");
  });

  it("covers 100% of branches in canAttemptMerge", () => {
    const invalidValues: Array<string | null | undefined> = [
      null,
      undefined,
      "",
      "   \t\n ",
      "unknown",
      "N/A",
      "na",
      "null",
      "NONE",
      "ab",
      "a",
      "near",
      "at ",
    ];

    for (const bad of invalidValues) {
      expect(canAttemptMerge(bad, "Behala chowrasta")).toEqual({
        allowed: false,
        blockReason: "NO_LOCATION_EVIDENCE",
      });
      expect(canAttemptMerge("Behala chowrasta", bad)).toEqual({
        allowed: false,
        blockReason: "NO_LOCATION_EVIDENCE",
      });
    }

    expect(canAttemptMerge("Behala chowrasta", "Salt Lake sector 5")).toEqual({
      allowed: true,
      blockReason: null,
    });
  });
});

describe("Deduper & Similarity Matching", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalForceFallback = process.env.FORCE_FALLBACK;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-deduper-key";
    delete process.env.FORCE_FALLBACK;
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
    process.env.FORCE_FALLBACK = originalForceFallback;
  });

  it("merges the 3 true duplicate pairs across languages and spellings", async () => {
    for (const pair of duplicateFixtures.true_duplicate_pairs) {
      vi.clearAllMocks();
      if ("gemini_judgment" in pair && pair.gemini_judgment) {
        generateContentMock.mockResolvedValueOnce({
          text: JSON.stringify(pair.gemini_judgment),
        });
      }

      const out = await dedupeCandidate({
        candidate: toCandidate(pair.candidate),
        existing_clusters: [toClusterSummary(pair.existing)],
      });

      expect(out.decision, pair.id).toBe("merged");
      expect(out.target_cluster_id).toBe(pair.existing.cluster_id);
      expect(out.merge_blocked_reason).toBeNull();
    }
  });

  it("never merges pairs with different locations or conflicting landmark numbers (zero Gemini calls)", async () => {
    for (const pair of duplicateFixtures.different_location_pairs) {
      const out = await dedupeCandidate({
        candidate: toCandidate(pair.candidate),
        existing_clusters: [toClusterSummary(pair.existing)],
      });

      expect(out.decision, pair.id).toBe("new_cluster");
      expect(out.target_cluster_id).toBeNull();
    }
    expect(generateContentMock).toHaveBeenCalledTimes(0);
  });

  it("blocks all 3 missing-location pairs with NO_LOCATION_EVIDENCE and ZERO Gemini calls", async () => {
    for (const pair of duplicateFixtures.missing_location_pairs) {
      const out = await dedupeCandidate({
        candidate: toCandidate(pair.candidate),
        existing_clusters: [toClusterSummary(pair.existing)],
      });

      expect(out.decision, pair.id).toBe("new_cluster");
      expect(out.merge_blocked_reason).toBe("NO_LOCATION_EVIDENCE");
      expect(out.target_cluster_id).toBeNull();
    }
    expect(generateContentMock).toHaveBeenCalledTimes(0);
  });

  it("rejects reports more than 6 hours apart at the exact same location", async () => {
    const existing = toClusterSummary(
      duplicateFixtures.true_duplicate_pairs[0]!.existing
    );
    const laterCandidate = {
      ...toCandidate(duplicateFixtures.true_duplicate_pairs[0]!.candidate),
      receivedAt: "2026-12-05T17:01:00.000Z", // > 6 hours after 10:00Z
    };

    const out = await dedupeCandidate({
      candidate: laterCandidate,
      existing_clusters: [existing],
    });

    expect(out.decision).toBe("new_cluster");
    expect(out.target_cluster_id).toBeNull();
    expect(out.dedupe_reason).toContain(
      `${SIMILARITY_THRESHOLDS.TEMPORAL_WINDOW_HOURS}-hour`
    );
    expect(generateContentMock).toHaveBeenCalledTimes(0);
  });

  it("handles gray-zone Gemini confidence thresholds (>= 0.75 merges, 0.6 -> possible_duplicate, failure -> fallback possible_duplicate)", async () => {
    const saltLakePair = duplicateFixtures.true_duplicate_pairs[1]!;

    // 1. Confidence 0.90 -> merged
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        same_incident: true,
        confidence: 0.9,
        reason: "Confirmed same flood at Salt Lake sector 5.",
      }),
    });
    const mergedOut = await dedupeCandidate({
      candidate: toCandidate(saltLakePair.candidate),
      existing_clusters: [toClusterSummary(saltLakePair.existing)],
    });
    expect(mergedOut.decision).toBe("merged");
    expect(mergedOut.deduper_mode).toBe("gemini");

    // 2. Confidence 0.60 -> possible_duplicate
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        same_incident: true,
        confidence: 0.6,
        reason: "Uncertain whether same household.",
      }),
    });
    const uncertainOut = await dedupeCandidate({
      candidate: toCandidate(saltLakePair.candidate),
      existing_clusters: [toClusterSummary(saltLakePair.existing)],
    });
    expect(uncertainOut.decision).toBe("possible_duplicate");
    expect(uncertainOut.deduper_mode).toBe("gemini");

    // 3. Gemini 429 error -> fallback possible_duplicate
    generateContentMock.mockRejectedValueOnce(
      new ApiError({ message: "rate limit", status: 429 })
    );
    const fallbackOut = await dedupeCandidate({
      candidate: toCandidate(saltLakePair.candidate),
      existing_clusters: [toClusterSummary(saltLakePair.existing)],
    });
    expect(fallbackOut.decision).toBe("possible_duplicate");
    expect(fallbackOut.deduper_mode).toBe("fallback");
    expect(fallbackOut.fallback_reason).toBe("GEMINI_RATE_LIMITED");
  });

  it("never auto-merges conflicting incident types (medical vs flood) at the same location", () => {
    const sim = evaluatePairSimilarity(
      {
        maskedText: "Ambulance chahiye, road accident bleeding at Garia more",
        receivedAt: "2026-12-05T10:05:00.000Z",
        location: "Garia more",
        people_count: 1,
        injuries: true,
        resources_needed: ["ambulance"],
      },
      {
        maskedText: "Water rising fast need boat at Garia more",
        receivedAt: "2026-12-05T10:00:00.000Z",
        location: "Garia more",
        people_count: null,
        injuries: null,
        resources_needed: ["boat"],
      }
    );

    expect(sim.incidentTypeConflict).toBe(true);
    expect(sim.route).toBe("type_conflict_possible_duplicate");
  });

  it("blocks wrong merges eval-29->eval-17 and eval-34->eval-27 even with mocked Gemini 0.95 confidence, while merging eval-35->eval-34 and all 3 dataset pairs", async () => {
    const eval17Cluster: ExistingClusterSummary = {
      cluster_id: "550e8400-e29b-41d4-a716-446655449017",
      primary_report_id: "550e8400-e29b-41d4-a716-446655449017",
      member_report_ids: ["550e8400-e29b-41d4-a716-446655449017"],
      primary_masked_text:
        "Water rising fast near Howrah Station, total 5 people stranded on terrace, send boat urgently",
      location: "Howrah Station",
      urgency: "high",
      people_count: 5,
      injuries: null,
      resources_needed: ["boat"],
      confidence: 0.92,
      receivedAt: "2026-12-05T10:00:00.000Z",
      verification_status: "pending",
    };

    const eval29Cand: DeduperCandidate = {
      messageId: "550e8400-e29b-41d4-a716-446655449029",
      maskedText:
        "Howrah Stn kache water logging 😩 5 minute se light nhi h, food ar blanket drkar please",
      location: "Howrah Stn",
      urgency: "medium",
      people_count: null,
      injuries: null,
      resources_needed: ["food"],
      confidence: 0.85,
      receivedAt: "2026-12-05T10:05:00.000Z",
      verification_status: "pending",
    };

    // Mock Gemini returning same_incident=true, confidence=0.95 to prove deterministic gates block it.
    generateContentMock.mockResolvedValue({
      text: JSON.stringify({
        same_incident: true,
        confidence: 0.95,
        reason: "Both mention Howrah.",
      }),
    });

    const blocked29 = await dedupeCandidate({
      candidate: eval29Cand,
      existing_clusters: [eval17Cluster],
    });
    expect(blocked29.decision).toBe("possible_duplicate");
    expect(blocked29.decision).not.toBe("merged");
    expect(generateContentMock).toHaveBeenCalledTimes(0);

    const eval27Cluster: ExistingClusterSummary = {
      cluster_id: "550e8400-e29b-41d4-a716-446655449027",
      primary_report_id: "550e8400-e29b-41d4-a716-446655449027",
      member_report_ids: ["550e8400-e29b-41d4-a716-446655449027"],
      primary_masked_text:
        "Plz help 🙏 Behala chourasta ke pas roof pe family fasa h 😭 ration aur tarpaulin chaiye",
      location: "Behala chourasta",
      urgency: "high",
      people_count: null,
      injuries: null,
      resources_needed: ["food"],
      confidence: 0.88,
      receivedAt: "2026-12-05T10:00:00.000Z",
      verification_status: "pending",
    };

    const eval34Cand: DeduperCandidate = {
      messageId: "550e8400-e29b-41d4-a716-446655449034",
      maskedText:
        "Behala chowrasta ke paas mere ghar me paani bhar gaya hai, 3 log fase hain, bachao",
      location: "Behala chowrasta",
      urgency: "high",
      people_count: 3,
      injuries: null,
      resources_needed: [],
      confidence: 0.92,
      receivedAt: "2026-12-05T10:05:00.000Z",
      verification_status: "pending",
    };

    const blocked34 = await dedupeCandidate({
      candidate: eval34Cand,
      existing_clusters: [eval27Cluster],
    });
    expect(blocked34.decision).toBe("possible_duplicate");
    expect(blocked34.decision).not.toBe("merged");

    // True duplicate eval-35 merges cleanly with standalone eval-34, NOT eval-27
    const eval34Cluster: ExistingClusterSummary = {
      cluster_id: eval34Cand.messageId,
      primary_report_id: eval34Cand.messageId,
      member_report_ids: [eval34Cand.messageId],
      primary_masked_text: eval34Cand.maskedText,
      location: eval34Cand.location,
      urgency: eval34Cand.urgency,
      people_count: eval34Cand.people_count,
      injuries: eval34Cand.injuries,
      resources_needed: eval34Cand.resources_needed,
      confidence: eval34Cand.confidence,
      receivedAt: eval34Cand.receivedAt,
      verification_status: "pending",
    };
    const eval35Cand: DeduperCandidate = {
      messageId: "550e8400-e29b-41d4-a716-446655449035",
      maskedText:
        "Behala chourasta ke pass mere ghar me pani bhar gaya hai, 3 log fase hain, bachao",
      location: "Behala chourasta",
      urgency: "high",
      people_count: 3,
      injuries: null,
      resources_needed: [],
      confidence: 0.9,
      receivedAt: "2026-12-05T10:06:00.000Z",
      verification_status: "pending",
    };
    const merged35 = await dedupeCandidate({
      candidate: eval35Cand,
      existing_clusters: [eval27Cluster, eval34Cluster],
    });
    expect(merged35.decision).toBe("merged");
    expect(merged35.target_cluster_id).toBe(eval34Cand.messageId);

    // Remaining two labelled dataset true pairs also merge cleanly via gray-zone confirmation
    const eval36Cluster: ExistingClusterSummary = {
      cluster_id: "550e8400-e29b-41d4-a716-446655449036",
      primary_report_id: "550e8400-e29b-41d4-a716-446655449036",
      member_report_ids: ["550e8400-e29b-41d4-a716-446655449036"],
      primary_masked_text:
        "Amar bari te jol dhukche, buro dadu ke niye jete parchi na, Salt Lake sector 5",
      location: "Salt Lake sector 5",
      urgency: "high",
      people_count: null,
      injuries: null,
      resources_needed: [],
      confidence: 0.88,
      receivedAt: "2026-12-05T10:00:00.000Z",
      verification_status: "needs_verification",
    };
    const eval37Merged = await dedupeCandidate({
      candidate: {
        messageId: "550e8400-e29b-41d4-a716-446655449037",
        maskedText:
          "Floodwater entering house at sector 5 Salt Lake, unable to evacuate elderly grandfather",
        location: "sector 5 Salt Lake",
        urgency: "high",
        people_count: null,
        injuries: null,
        resources_needed: [],
        confidence: 0.87,
        receivedAt: "2026-12-05T10:05:00.000Z",
        verification_status: "needs_verification",
      },
      existing_clusters: [eval36Cluster],
    });
    expect(eval37Merged.decision).toBe("merged");

    const eval38Cluster: ExistingClusterSummary = {
      cluster_id: "550e8400-e29b-41d4-a716-446655449038",
      primary_report_id: "550e8400-e29b-41d4-a716-446655449038",
      member_report_ids: ["550e8400-e29b-41d4-a716-446655449038"],
      primary_masked_text:
        "Garia More par tree girne se accident hua hai, 1 aadmi ka khoon beh raha hai, ambulance chahiye",
      location: "Garia More",
      urgency: "critical",
      people_count: 1,
      injuries: true,
      resources_needed: ["ambulance"],
      confidence: 0.94,
      receivedAt: "2026-12-05T10:00:00.000Z",
      verification_status: "pending",
    };
    const eval39Merged = await dedupeCandidate({
      candidate: {
        messageId: "550e8400-e29b-41d4-a716-446655449039",
        maskedText:
          "Accident after tree fell near Garia More, 1 man bleeding badly, send ambulance fast",
        location: "Garia More",
        urgency: "critical",
        people_count: 1,
        injuries: true,
        resources_needed: ["ambulance"],
        confidence: 0.93,
        receivedAt: "2026-12-05T10:04:00.000Z",
        verification_status: "pending",
      },
      existing_clusters: [eval38Cluster],
    });
    expect(eval39Merged.decision).toBe("merged");
  });

  it("blocks generic-token-only matches and non-matching distinctive locations without calling Gemini", async () => {
    generateContentMock.mockResolvedValue({
      text: JSON.stringify({
        same_incident: true,
        confidence: 0.99,
        reason: "LLM tried to merge on generic word.",
      }),
    });

    const nonMatchingPairs: Array<[string, string]> = [
      ["Station Road", "Station Crossing"],
      ["Central Hospital", "Medical Hospital"],
      ["Relief Camp Gate", "School Gate"],
      ["Sealdah station", "Howrah station"],
      ["Kalighat mandir", "Behala mandir"],
      ["Park Street", "Park Circus"],
    ];

    for (const [locA, locB] of nonMatchingPairs) {
      const out = await dedupeCandidate({
        candidate: {
          messageId: "550e8400-e29b-41d4-a716-446655448801",
          maskedText: `Water rising fast at ${locA}, need boat`,
          location: locA,
          urgency: "high",
          people_count: 2,
          injuries: null,
          resources_needed: ["boat"],
          confidence: 0.9,
          receivedAt: "2026-12-05T10:05:00.000Z",
          verification_status: "pending",
        },
        existing_clusters: [
          {
            cluster_id: "550e8400-e29b-41d4-a716-446655448800",
            primary_report_id: "550e8400-e29b-41d4-a716-446655448800",
            member_report_ids: ["550e8400-e29b-41d4-a716-446655448800"],
            primary_masked_text: `Water rising fast at ${locB}, need boat`,
            location: locB,
            urgency: "high",
            people_count: 2,
            injuries: null,
            resources_needed: ["boat"],
            confidence: 0.9,
            receivedAt: "2026-12-05T10:00:00.000Z",
            verification_status: "pending",
          },
        ],
      });

      expect(out.decision, `${locA} vs ${locB}`).toBe("new_cluster");
    }
    expect(generateContentMock).toHaveBeenCalledTimes(0);
  });

  it("cleans trailing locative filler phrases while keeping literal landmarks and substrings", () => {
    const cases: Array<{ raw: string; text: string; expected: string }> = [
      {
        raw: "Barrackpore station er pashe",
        text: "Barrackpore station er pashe amader barite buro dadu o 2 baccha atke geche",
        expected: "Barrackpore station",
      },
      {
        raw: "Haldia port er kache",
        text: "Haldia port er kache ashray kendre kono chot nei",
        expected: "Haldia port",
      },
      {
        raw: "Digha sea beach er pashe",
        text: "Digha sea beach er pashe rasta dube geche",
        expected: "Digha sea beach",
      },
      {
        raw: "Khardah bazar er kache",
        text: "Khardah bazar er kache amader barite jol dhukche",
        expected: "Khardah bazar",
      },
      {
        raw: "Behala chourasta ke pass",
        text: "Behala chourasta ke pass mere ghar me pani bhar gaya hai",
        expected: "Behala chourasta",
      },
      {
        raw: "Sundarbans elakay",
        text: "Sundarbans elakay bandh bhenge geche",
        expected: "Sundarbans",
      },
      {
        raw: "Baguiati more te",
        text: "ekta nauka pathan Baguiati more te",
        expected: "Baguiati more",
      },
      {
        raw: "Sealdah station ke paas",
        text: "Sealdah station ke paas 2 bacche ko chot lagi hai",
        expected: "Sealdah station",
      },
      {
        raw: "Kalighat mandir ke paas",
        text: "Kalighat mandir ke paas chhat par 4 log fase hain",
        expected: "Kalighat mandir",
      },
      {
        raw: "Dum Dum Metro",
        text: "Trapped near Dum Dum Metro",
        expected: "Dum Dum Metro",
      },
      {
        raw: "New Town relief camp",
        text: "Requesting shelter at New Town relief camp",
        expected: "New Town relief camp",
      },
    ];

    for (const c of cases) {
      const cleaned = normalizeDisplayLocation(c.raw, c.text);
      expect(cleaned).toBe(c.expected);
      expect(c.text.includes(cleaned!)).toBe(true);
    }

    // Never returns a cleaned value that loses all distinctive tokens or is missing from message
    expect(
      normalizeDisplayLocation("Station near", "Water at Station near market")
    ).toBe("Station near");
    expect(
      normalizeDisplayLocation("Tollygunge ke paas", "Water near Sealdah")
    ).toBe("Tollygunge ke paas");
  });
});

describe("Safe Cluster Aggregation & Cluster-Level Auditor Checks", () => {
  it("takes MAX people_count (never sum), highest urgency, union resources, and detects verification conflicts", () => {
    const agg = aggregateClusterMembers([
      {
        id: "m-1",
        maskedText: "3 log fase hain Behala chowrasta need water",
        receivedAt: "2026-12-05T10:00:00.000Z",
        language: "hindi",
        location: "Behala chowrasta",
        people_count: 3,
        injuries: null,
        injury_detail: null,
        resources_needed: ["water"],
        urgency: "high",
        priority_score: 60,
        confidence: 0.92,
        verification_status: "confirmed",
      },
      {
        id: "m-2",
        maskedText: "2 log stranded Behala chourasta need boat",
        receivedAt: "2026-12-05T10:05:00.000Z",
        language: "mixed",
        location: "Behala chourasta",
        people_count: 2,
        injuries: false,
        injury_detail: null,
        resources_needed: ["boat", "water"],
        urgency: "critical",
        priority_score: 80,
        confidence: 0.85,
        verification_status: "pending",
      },
    ]);

    expect(agg.primary_report_id).toBe("m-1");
    expect(agg.people_count).toBe(3); // MAX, not 3+2=5!
    expect(agg.people_count_note).toBe("corroborated across 2 reports");
    expect(agg.urgency).toBe("critical");
    expect(agg.resources_needed).toEqual(["water", "boat"]);
    expect(agg.injuries).toBe(false);
    expect(agg.location).toBe("Behala chowrasta");
    expect(agg.verificationOutcomeConflict).toBe(true);
  });

  it("splits illegal null-location merges and repairs summed counts / ungrounded cluster resources", () => {
    const nullLocCheck = assertNoNullLocationMerge({
      cluster_id: "c-illegal",
      location: "Behala chowrasta",
      people_count: 3,
      resources_needed: [],
      members: [
        {
          messageId: "m-1",
          maskedText: "3 log fase Behala chowrasta",
          location: "Behala chowrasta",
          people_count: 3,
          resources_needed: [],
        },
        {
          messageId: "m-2",
          maskedText: "help!!!",
          location: null,
          people_count: null,
          resources_needed: [],
        },
      ],
    });
    expect(nullLocCheck.valid).toBe(false);
    expect(nullLocCheck.flag).toBe("ILLEGAL_NULL_LOCATION_MERGE");

    const badAudit = auditCluster({
      cluster_id: "c-illegal",
      location: "Behala chowrasta",
      people_count: 3,
      resources_needed: [],
      members: [
        {
          messageId: "m-1",
          maskedText: "3 log fase Behala chowrasta",
          location: "Behala chowrasta",
          people_count: 3,
          resources_needed: [],
        },
        {
          messageId: "m-2",
          maskedText: "help!!!",
          location: null,
          people_count: null,
          resources_needed: [],
        },
      ],
    });
    expect(badAudit.split_required).toBe(true);
    expect(badAudit.hallucination_flags).toContain("ILLEGAL_NULL_LOCATION_MERGE");

    // Cluster with summed people_count (5 instead of max 3) and ungrounded "medical"
    const repairAudit = auditCluster({
      cluster_id: "c-repair",
      location: "Garia more",
      people_count: 5,
      resources_needed: ["ambulance", "medical"],
      members: [
        {
          messageId: "m-1",
          maskedText: "Ambulance chahiye 3 log Garia more",
          location: "Garia more",
          people_count: 3,
          resources_needed: ["ambulance"],
        },
        {
          messageId: "m-2",
          maskedText: "2 log at Garia more need ambulance",
          location: "Garia more",
          people_count: 2,
          resources_needed: ["ambulance", "medical"],
        },
      ],
    });
    expect(repairAudit.split_required).toBe(false);
    expect(repairAudit.hallucination_flags).toEqual(
      expect.arrayContaining(["HALLUCINATED_PEOPLE_COUNT", "UNGROUNDED_RESOURCE"])
    );
    expect(repairAudit.repaired_people_count).toBe(3);
    expect(repairAudit.repaired_resources_needed).toEqual(["ambulance"]);
  });
});
