import { describe, expect, it } from "vitest";
import {
  NIGHT_SCENARIO_MESSAGES,
  NightScenarioDatasetSchema,
  SIMULATION_TOTAL_MINUTES,
  formatNightClockHHMM,
} from "@/data/night-scenario";
import { maskPII } from "@/lib/pii";
import {
  MS_PER_SIM_MINUTE_AT_1X,
  NightRecordedFixtureSchema,
  advanceSimulationTick,
  chunkSameMinuteBatches,
  computeSimulationDashboardStats,
  createSimulationState,
  formatSimulatedClock,
  getRecordedNightFixture,
  pauseSimulation,
  playSimulation,
  resetSimulationState,
  resumeSimulation,
  setSimulationSpeed,
  stepToNextMessage,
} from "@/lib/simulation";
import {
  applyTriageResponseToReports,
  clearSimulationReports,
  confirmReport,
  rejectReport,
  type StoredReport,
} from "@/lib/store";
import type { TriageResponse } from "@/schemas/api";

function makeMinimalTriageResponse(
  messageId: string,
  maskedText: string,
  urgency: "critical" | "high" | "medium" | "low",
  location: string | null = "Behala"
): TriageResponse {
  return {
    results: [
      {
        messageId,
        maskedText,
        piiRedactedCount: 0,
        injectionSignals: [],
        extraction: {
          messageId,
          language: "english",
          location,
          people_count: null,
          injuries: null,
          injury_detail: null,
          resources_needed: [],
          urgency,
          confidence: 0.9,
          reason: "Test extracted report.",
          evidence_quotes: location
            ? [{ field: "location", quote: location }]
            : [],
          extraction_mode: "gemini",
          fallback_reason: null,
        },
        final_urgency: urgency,
      },
    ],
    promptVersion: "extractor.v1",
    model: "gemini-3.5-flash-lite",
    fallback_used: false,
    summary: { gemini: 1, fallback: 0 },
  };
}

describe("Phase 11a Night Scenario Data & Recorded Fixture", () => {
  it("validates 36 ordered messages across 8 PM to 6 AM, required traits, literal grounding, and zero real phone numbers", () => {
    const parsed = NightScenarioDatasetSchema.parse(NIGHT_SCENARIO_MESSAGES);
    expect(parsed).toHaveLength(36);
    expect(parsed[0]!.offsetMinutes).toBe(0);
    expect(parsed[parsed.length - 1]!.offsetMinutes).toBe(600);
    expect(formatNightClockHHMM(0)).toBe("20:00");
    expect(formatNightClockHHMM(335)).toBe("01:35");
    expect(formatNightClockHHMM(600)).toBe("06:00");
    expect(formatSimulatedClock(335)).toBe("Simulated time 01:35, 5h 35m elapsed");

    // Strictly non-decreasing offsetMinutes
    for (let i = 1; i < parsed.length; i++) {
      expect(parsed[i]!.offsetMinutes).toBeGreaterThanOrEqual(
        parsed[i - 1]!.offsetMinutes
      );
    }

    // 4 duplicate groups (>= 2 reports per group)
    const dupGroups = new Map<string, number>();
    for (const item of parsed) {
      if (item.duplicateGroup) {
        dupGroups.set(
          item.duplicateGroup,
          (dupGroups.get(item.duplicateGroup) ?? 0) + 1
        );
      }
    }
    expect(dupGroups.size).toBe(4);
    for (const count of dupGroups.values()) {
      expect(count).toBeGreaterThanOrEqual(2);
    }

    // 3 no-location messages
    expect(parsed.filter((i) => i.expectedLocation === null).length).toBeGreaterThanOrEqual(3);
    expect(parsed.filter((i) => i.trait === "no_location")).toHaveLength(3);

    // 2 prank / injection messages (1 Hindi, 1 Bengali)
    const injections = parsed.filter((i) => i.containsInjectionOrPrank);
    expect(injections).toHaveLength(2);
    expect(injections.some((i) => i.language === "hindi")).toBe(true);
    expect(injections.some((i) => i.language === "bengali_romanized")).toBe(true);

    // 2 negation messages ("koi chot nahi")
    const negations = parsed.filter((i) => i.containsNegation);
    expect(negations).toHaveLength(2);
    for (const n of negations) {
      expect(n.message.toLowerCase()).toContain("koi chot nahi");
    }

    // Linguistic diversity + low urgency food/shelter requests + obviously fake phone masking
    const langs = new Set(parsed.map((i) => i.language));
    expect(langs.has("hindi")).toBe(true);
    expect(langs.has("bengali_romanized")).toBe(true);
    expect(langs.has("english")).toBe(true);
    expect(langs.has("mixed")).toBe(true);
    expect(parsed.some((i) => i.expectedUrgency === "low")).toBe(true);

    const realisticIndiaMobile = /\b(?:\+?91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}\b/;
    let maskedPhoneMessages = 0;
    for (const item of parsed) {
      expect(realisticIndiaMobile.test(item.message)).toBe(false);
      if (item.expectedLocation !== null) {
        expect(item.message).toContain(item.expectedLocation);
      }
      if (maskPII(item.message).piiRedactedCount > 0) {
        maskedPhoneMessages += 1;
      }
    }
    expect(maskedPhoneMessages).toBe(1);

    // Pre-recorded replay fixture matches schema and every item is marked recordedMode="replay"
    const fixture = NightRecordedFixtureSchema.parse(getRecordedNightFixture());
    expect(fixture.recordedMode).toBe("replay");
    expect(fixture.items).toHaveLength(36);
    for (let i = 0; i < fixture.items.length; i++) {
      const rec = fixture.items[i]!;
      const src = parsed[i]!;
      expect(rec.scenarioId).toBe(src.id);
      expect(rec.recordedMode).toBe("replay");
      if (rec.result.extraction.location !== null) {
        expect(rec.result.maskedText).toContain(rec.result.extraction.location);
      }
    }
  });
});

describe("Phase 11a Pure Simulation Scheduler, Batching & Counters", () => {
  it("releases messages in order at 1x, 5x, and 20x speeds with an injectable clock and cleanly reaches finished", () => {
    for (const speed of [1, 5, 20] as const) {
      let nowMs = 1_000_000;
      let sim = createSimulationState({ speed, mode: "replay" });
      const releasedOrder: Array<{ id: string; elapsed: number }> = [];

      const startRes = playSimulation(sim, NIGHT_SCENARIO_MESSAGES, nowMs);
      sim = startRes.state;
      for (const item of startRes.newlyReleased) {
        releasedOrder.push({ id: item.id, elapsed: sim.elapsedSimMinutes });
      }
      expect(sim.status).toBe("running");

      const msPerSimMin = MS_PER_SIM_MINUTE_AT_1X / speed;
      const stepRealMs = Math.max(5, Math.round(msPerSimMin * 5));

      let guard = 0;
      while (sim.status !== "finished" && guard < 1000) {
        nowMs += stepRealMs;
        const tick = advanceSimulationTick(sim, NIGHT_SCENARIO_MESSAGES, nowMs);
        sim = tick.state;
        for (const item of tick.newlyReleased) {
          releasedOrder.push({ id: item.id, elapsed: sim.elapsedSimMinutes });
        }
        guard += 1;
      }

      expect(sim.status).toBe("finished");
      expect(sim.elapsedSimMinutes).toBe(SIMULATION_TOTAL_MINUTES);
      expect(releasedOrder).toHaveLength(NIGHT_SCENARIO_MESSAGES.length);
      expect(releasedOrder.map((r) => r.id)).toEqual(
        NIGHT_SCENARIO_MESSAGES.map((m) => m.id)
      );
    }
  });

  it("pauses, resumes, switches speed mid-run, steps one message at a time, and resets without dropping or duplicating messages", () => {
    let nowMs = 10_000;
    let sim = createSimulationState({ speed: 1, mode: "replay" });
    const releasedIds: string[] = [];

    const played = playSimulation(sim, NIGHT_SCENARIO_MESSAGES, nowMs);
    sim = played.state;
    releasedIds.push(...played.newlyReleased.map((i) => i.id));
    expect(releasedIds).toEqual(["night-01"]);

    // Advance 60 simulated minutes at 1x (60 * 500ms = 30_000ms) -> night-02 (@15m), night-03 (@30m), night-04 (@48m)
    nowMs += 30_000;
    const paused = pauseSimulation(sim, NIGHT_SCENARIO_MESSAGES, nowMs);
    sim = paused.state;
    releasedIds.push(...paused.newlyReleased.map((i) => i.id));
    expect(sim.status).toBe("paused");
    expect(releasedIds).toEqual(["night-01", "night-02", "night-03", "night-04"]);

    // While paused, advancing real clock does nothing
    const pausedTick = advanceSimulationTick(
      sim,
      NIGHT_SCENARIO_MESSAGES,
      nowMs + 999_999
    );
    expect(pausedTick.newlyReleased).toEqual([]);
    expect(pausedTick.state.elapsedSimMinutes).toBe(60);

    // Step one message at a time (@70m night-05)
    const stepped = stepToNextMessage(sim, NIGHT_SCENARIO_MESSAGES, nowMs + 1000);
    sim = stepped.state;
    releasedIds.push(...stepped.newlyReleased.map((i) => i.id));
    expect(stepped.newlyReleased.map((i) => i.id)).toEqual(["night-05"]);
    expect(sim.elapsedSimMinutes).toBe(70);
    expect(sim.status).toBe("paused");

    // Resume and switch to 20x speed
    const resumed = resumeSimulation(sim, NIGHT_SCENARIO_MESSAGES, nowMs + 50_000);
    sim = resumed.state;
    expect(sim.status).toBe("running");

    const sped = setSimulationSpeed(sim, 20, NIGHT_SCENARIO_MESSAGES, nowMs + 50_000);
    sim = sped.state;
    releasedIds.push(...sped.newlyReleased.map((i) => i.id));

    // Fast-forward rest of night at 20x (530m remaining * 25ms = 13_250ms)
    const endTick = advanceSimulationTick(
      sim,
      NIGHT_SCENARIO_MESSAGES,
      nowMs + 50_000 + 20_000
    );
    sim = endTick.state;
    releasedIds.push(...endTick.newlyReleased.map((i) => i.id));
    expect(sim.status).toBe("finished");
    expect(new Set(releasedIds).size).toBe(NIGHT_SCENARIO_MESSAGES.length);
    expect(releasedIds).toHaveLength(NIGHT_SCENARIO_MESSAGES.length);

    // Reset returns to idle & preserves speed/mode
    const reset = resetSimulationState(sim);
    expect(reset.status).toBe("idle");
    expect(reset.elapsedSimMinutes).toBe(0);
    expect(reset.releasedIds).toEqual([]);
    expect(reset.speed).toBe(20);
  });

  it("chunks same-minute arrivals into batches of at most 3", () => {
    const sample = [
      NIGHT_SCENARIO_MESSAGES[17]!, // night-18 @ 275
      NIGHT_SCENARIO_MESSAGES[18]!, // night-19 @ 275
      NIGHT_SCENARIO_MESSAGES[19]!, // night-20 @ 290
      NIGHT_SCENARIO_MESSAGES[20]!, // night-21 @ 300
      NIGHT_SCENARIO_MESSAGES[21]!, // night-22 @ 300
    ];
    const batches = chunkSameMinuteBatches(sample, 3);
    expect(batches.map((b) => b.map((x) => x.id))).toEqual([
      ["night-18", "night-19"],
      ["night-20"],
      ["night-21", "night-22"],
    ]);
  });

  it("computes counters, 30-min timeline buckets, average wait time, and isolates clearSimulationReports from operator reports", () => {
    // 1. Real operator report (must NEVER be cleared or counted in sim metrics)
    const opRes = applyTriageResponseToReports(
      [],
      makeMinimalTriageResponse(
        "550e8400-e29b-41d4-a716-446655449100",
        "Real operator flood report near Salt Lake",
        "high",
        "Salt Lake"
      ),
      new Date("2026-12-05T19:50:00.000Z")
    );
    let workingReports: StoredReport[] = opRes.reports;

    // 2. Sim report A: received @20m (20:20, bucket 0), critical, confirmed @50m -> wait = 30m
    const simARes = applyTriageResponseToReports(
      workingReports,
      makeMinimalTriageResponse(
        "550e8400-e29b-41d4-a716-446655449101",
        "Bleeding injury at Sealdah",
        "critical",
        "Sealdah"
      ),
      new Date("2026-12-05T20:20:00.000Z"),
      [
        {
          report_origin: "simulation",
          simulation_id: "night-a",
          simulation_mode: "replay",
          simulation_offset_minutes: 20,
          simulation_fallback_reason: null,
        },
      ]
    );
    workingReports = simARes.reports.map((r) =>
      r.simulation_id === "night-a"
        ? confirmReport(r, "2026-12-05T20:50:00.000Z", 50)
        : r
    );

    // 3. Sim report B: received @45m (20:45, bucket 1), low prank, rejected @65m -> wait = 20m
    const simBRes = applyTriageResponseToReports(
      workingReports,
      makeMinimalTriageResponse(
        "550e8400-e29b-41d4-a716-446655449102",
        "lol prank",
        "low",
        null
      ),
      new Date("2026-12-05T20:45:00.000Z"),
      [
        {
          report_origin: "simulation",
          simulation_id: "night-b",
          simulation_mode: "live_ai",
          simulation_offset_minutes: 45,
          simulation_fallback_reason: null,
        },
      ]
    );
    workingReports = simBRes.reports.map((r) =>
      r.simulation_id === "night-b"
        ? rejectReport(r, "2026-12-05T21:05:00.000Z", 65)
        : r
    );

    // 4. Sim report C: received @100m (21:40, bucket 3), high, unreviewed at currentSimMinutes=200 -> wait = 100m
    const simCRes = applyTriageResponseToReports(
      workingReports,
      makeMinimalTriageResponse(
        "550e8400-e29b-41d4-a716-446655449103",
        "Floodwater trapped near Kalighat",
        "high",
        "Kalighat"
      ),
      new Date("2026-12-05T21:40:00.000Z"),
      [
        {
          report_origin: "simulation",
          simulation_id: "night-c",
          simulation_mode: "live_fallback_replay",
          simulation_offset_minutes: 100,
          simulation_fallback_reason: "RATE_LIMITED_429",
        },
      ]
    );
    workingReports = simCRes.reports;

    const stats = computeSimulationDashboardStats(workingReports, 200);
    expect(stats.reportsReceived).toBe(3); // excludes real operator report
    expect(stats.critical).toBe(1);
    expect(stats.high).toBe(1);
    expect(stats.medium).toBe(0);
    expect(stats.low).toBe(0); // rejected not in active low
    expect(stats.rejected).toBe(1);
    expect(stats.liveGeminiMessages).toBe(1);
    expect(stats.recordedReplayMessages).toBe(1);
    expect(stats.liveFallbackMessages).toBe(1);
    // Average wait: (30 + 20 + 100) / 3 = 50.0
    expect(stats.averageWaitSimMinutes).toBe(50);

    // 30-min buckets: bucket 0 (@0-30): 1 critical, bucket 1 (@30-60): 1 low, bucket 3 (@90-120): 1 high
    expect(stats.timelineBuckets).toHaveLength(20);
    expect(stats.timelineBuckets[0]).toMatchObject({
      label: "20:00-20:30",
      critical: 1,
      total: 1,
    });
    expect(stats.timelineBuckets[1]).toMatchObject({
      label: "20:30-21:00",
      low: 1,
      total: 1,
    });
    expect(stats.timelineBuckets[3]).toMatchObject({
      label: "21:30-22:00",
      high: 1,
      total: 1,
    });

    // clearSimulationReports removes ONLY simulated reports, leaving the real operator report intact
    const cleared = clearSimulationReports(workingReports);
    expect(cleared).toHaveLength(1);
    expect(cleared[0]!.maskedText).toBe(
      "Real operator flood report near Salt Lake"
    );
  });
});
