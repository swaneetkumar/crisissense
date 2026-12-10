import { z } from "zod";
import {
  NIGHT_SCENARIO_MESSAGES,
  SIMULATION_NIGHT_START_HOUR,
  SIMULATION_TOTAL_MINUTES,
  formatNightClockHHMM,
  type NightScenarioItem,
} from "@/data/night-scenario";
import recordedFixtureJson from "@/data/night-scenario.recorded.json";
import { getEffectiveFields, type StoredReport } from "@/lib/store";
import { TriageSuccessItemSchema } from "@/schemas/api";
import type { Urgency } from "@/schemas/common";

export const SIMULATION_SPEED_OPTIONS = [1, 5, 20] as const;
export type SimulationSpeed = (typeof SIMULATION_SPEED_OPTIONS)[number];

export type SimulationStatus = "idle" | "running" | "paused" | "finished";
export type SimulationDataMode = "replay" | "live";

/**
 * 1x compresses the 10-hour (600 simulated minute) night into 5 real minutes
 * (300,000 ms), i.e. 500 ms per simulated minute.
 */
export const MS_PER_SIM_MINUTE_AT_1X = 300_000 / SIMULATION_TOTAL_MINUTES;

export const RecordedNightItemSchema = z.object({
  scenarioId: z.string().min(1),
  offsetMinutes: z.number().int().min(0).max(SIMULATION_TOTAL_MINUTES),
  recordedMode: z.literal("replay"),
  promptVersion: z.string().min(1),
  model: z.string().min(1),
  result: TriageSuccessItemSchema,
});
export type RecordedNightItem = z.infer<typeof RecordedNightItemSchema>;

export const NightRecordedFixtureSchema = z.object({
  version: z.literal(1),
  scenarioCount: z.number().int().positive(),
  recordedMode: z.literal("replay"),
  promptVersion: z.string().min(1),
  model: z.string().min(1),
  items: z.array(RecordedNightItemSchema).min(30),
});
export type NightRecordedFixture = z.infer<typeof NightRecordedFixtureSchema>;

let cachedRecordedFixture: NightRecordedFixture | null = null;

export function getRecordedNightFixture(): NightRecordedFixture {
  if (!cachedRecordedFixture) {
    cachedRecordedFixture = NightRecordedFixtureSchema.parse(recordedFixtureJson);
  }
  return cachedRecordedFixture;
}

export function getRecordedItemByScenarioId(
  scenarioId: string
): RecordedNightItem | null {
  const fixture = getRecordedNightFixture();
  return fixture.items.find((item) => item.scenarioId === scenarioId) ?? null;
}

export interface SimulationEngineState {
  status: SimulationStatus;
  speed: SimulationSpeed;
  mode: SimulationDataMode;
  elapsedSimMinutes: number;
  releasedIds: string[];
  lastTickRealMs: number | null;
}

export interface SimulationStepResult {
  state: SimulationEngineState;
  newlyReleased: NightScenarioItem[];
}

export function createSimulationState(
  overrides: Partial<
    Pick<SimulationEngineState, "speed" | "mode">
  > = {}
): SimulationEngineState {
  return {
    status: "idle",
    speed: overrides.speed ?? 1,
    mode: overrides.mode ?? "replay",
    elapsedSimMinutes: 0,
    releasedIds: [],
    lastTickRealMs: null,
  };
}

function collectDueItems(
  items: readonly NightScenarioItem[],
  releasedIds: readonly string[],
  maxOffsetMinutes: number
): NightScenarioItem[] {
  const releasedSet = new Set(releasedIds);
  const due: NightScenarioItem[] = [];
  for (const item of items) {
    if (!releasedSet.has(item.id) && item.offsetMinutes <= maxOffsetMinutes) {
      due.push(item);
    }
  }
  return due;
}

export function playSimulation(
  state: SimulationEngineState,
  items: readonly NightScenarioItem[],
  nowMs: number
): SimulationStepResult {
  if (state.status === "running") {
    return { state, newlyReleased: [] };
  }

  if (state.status === "paused") {
    return resumeSimulation(state, items, nowMs);
  }

  const baseState: SimulationEngineState =
    state.status === "finished"
      ? {
          ...state,
          elapsedSimMinutes: 0,
          releasedIds: [],
        }
      : state;

  const due = collectDueItems(
    items,
    baseState.releasedIds,
    Math.floor(baseState.elapsedSimMinutes + 1e-9)
  );
  const nextReleasedIds = [
    ...baseState.releasedIds,
    ...due.map((item) => item.id),
  ];
  const allReleased = nextReleasedIds.length >= items.length;
  const finished =
    allReleased && baseState.elapsedSimMinutes >= SIMULATION_TOTAL_MINUTES;

  return {
    state: {
      ...baseState,
      status: finished ? "finished" : "running",
      releasedIds: nextReleasedIds,
      lastTickRealMs: finished ? null : nowMs,
    },
    newlyReleased: due,
  };
}

export function advanceSimulationTick(
  state: SimulationEngineState,
  items: readonly NightScenarioItem[],
  nowMs: number
): SimulationStepResult {
  if (state.status !== "running") {
    return { state, newlyReleased: [] };
  }

  const previousRealMs = state.lastTickRealMs ?? nowMs;
  const deltaRealMs = Math.max(0, nowMs - previousRealMs);
  const msPerSimMinute = MS_PER_SIM_MINUTE_AT_1X / state.speed;
  const deltaSimMinutes =
    msPerSimMinute > 0 ? deltaRealMs / msPerSimMinute : SIMULATION_TOTAL_MINUTES;

  const nextElapsed = Math.min(
    SIMULATION_TOTAL_MINUTES,
    state.elapsedSimMinutes + deltaSimMinutes
  );

  const due = collectDueItems(
    items,
    state.releasedIds,
    Math.floor(nextElapsed + 1e-9)
  );
  const nextReleasedIds =
    due.length > 0
      ? [...state.releasedIds, ...due.map((item) => item.id)]
      : state.releasedIds;

  const allReleased = nextReleasedIds.length >= items.length;
  const finished = allReleased && nextElapsed >= SIMULATION_TOTAL_MINUTES;

  return {
    state: {
      ...state,
      status: finished ? "finished" : "running",
      elapsedSimMinutes: nextElapsed,
      releasedIds: nextReleasedIds,
      lastTickRealMs: finished ? null : nowMs,
    },
    newlyReleased: due,
  };
}

export function pauseSimulation(
  state: SimulationEngineState,
  items: readonly NightScenarioItem[],
  nowMs: number
): SimulationStepResult {
  if (state.status !== "running") {
    return { state, newlyReleased: [] };
  }
  const advanced = advanceSimulationTick(state, items, nowMs);
  if (advanced.state.status === "finished") {
    return advanced;
  }
  return {
    state: {
      ...advanced.state,
      status: "paused",
      lastTickRealMs: null,
    },
    newlyReleased: advanced.newlyReleased,
  };
}

export function resumeSimulation(
  state: SimulationEngineState,
  items: readonly NightScenarioItem[],
  nowMs: number
): SimulationStepResult {
  if (state.status !== "paused") {
    return { state, newlyReleased: [] };
  }
  const due = collectDueItems(
    items,
    state.releasedIds,
    Math.floor(state.elapsedSimMinutes + 1e-9)
  );
  const nextReleasedIds =
    due.length > 0
      ? [...state.releasedIds, ...due.map((item) => item.id)]
      : state.releasedIds;

  const allReleased = nextReleasedIds.length >= items.length;
  const finished =
    allReleased && state.elapsedSimMinutes >= SIMULATION_TOTAL_MINUTES;

  return {
    state: {
      ...state,
      status: finished ? "finished" : "running",
      releasedIds: nextReleasedIds,
      lastTickRealMs: finished ? null : nowMs,
    },
    newlyReleased: due,
  };
}

export function stepToNextMessage(
  state: SimulationEngineState,
  items: readonly NightScenarioItem[],
  nowMs: number
): SimulationStepResult {
  if (state.status === "finished") {
    return { state, newlyReleased: [] };
  }

  const releasedSet = new Set(state.releasedIds);
  const nextItem = items.find((item) => !releasedSet.has(item.id));

  if (!nextItem) {
    return {
      state: {
        ...state,
        status: "finished",
        elapsedSimMinutes: SIMULATION_TOTAL_MINUTES,
        lastTickRealMs: null,
      },
      newlyReleased: [],
    };
  }

  const nextReleasedIds = [...state.releasedIds, nextItem.id];
  const allReleased = nextReleasedIds.length >= items.length;
  const nextElapsed = allReleased
    ? SIMULATION_TOTAL_MINUTES
    : Math.max(state.elapsedSimMinutes, nextItem.offsetMinutes);

  const nextStatus: SimulationStatus = allReleased
    ? "finished"
    : state.status === "running"
      ? "running"
      : "paused";

  return {
    state: {
      ...state,
      status: nextStatus,
      elapsedSimMinutes: nextElapsed,
      releasedIds: nextReleasedIds,
      lastTickRealMs: nextStatus === "running" ? nowMs : null,
    },
    newlyReleased: [nextItem],
  };
}

export function setSimulationSpeed(
  state: SimulationEngineState,
  speed: SimulationSpeed,
  items: readonly NightScenarioItem[],
  nowMs: number
): SimulationStepResult {
  if (state.status === "running") {
    const flushed = advanceSimulationTick(state, items, nowMs);
    return {
      state: {
        ...flushed.state,
        speed,
        lastTickRealMs: flushed.state.status === "finished" ? null : nowMs,
      },
      newlyReleased: flushed.newlyReleased,
    };
  }
  return {
    state: { ...state, speed },
    newlyReleased: [],
  };
}

export function setSimulationMode(
  state: SimulationEngineState,
  mode: SimulationDataMode
): SimulationEngineState {
  return {
    ...state,
    mode,
  };
}

export function resetSimulationState(
  state: SimulationEngineState
): SimulationEngineState {
  return {
    ...state,
    status: "idle",
    elapsedSimMinutes: 0,
    releasedIds: [],
    lastTickRealMs: null,
  };
}

/**
 * Groups newly released scenario items that share the same simulated minute
 * into micro-batches of at most `maxBatchSize` (default 3) for live `/api/triage`.
 */
export function chunkSameMinuteBatches(
  items: readonly NightScenarioItem[],
  maxBatchSize = 3
): NightScenarioItem[][] {
  const limit = Math.max(1, Math.floor(maxBatchSize));
  const batches: NightScenarioItem[][] = [];
  let currentBatch: NightScenarioItem[] = [];
  let currentMinute: number | null = null;

  for (const item of items) {
    const minute = Math.floor(item.offsetMinutes);
    if (
      currentBatch.length === 0 ||
      (minute === currentMinute && currentBatch.length < limit)
    ) {
      currentBatch.push(item);
      currentMinute = minute;
    } else {
      batches.push(currentBatch);
      currentBatch = [item];
      currentMinute = minute;
    }
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }
  return batches;
}

/**
 * Formats the simulation clock exactly as:
 * "Simulated time 01:35, 5h 35m elapsed"
 */
export function formatSimulatedClock(offsetMinutes: number): string {
  const clamped = Math.max(
    0,
    Math.min(SIMULATION_TOTAL_MINUTES, Math.floor(offsetMinutes))
  );
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  const clockHHMM = formatNightClockHHMM(clamped);
  return `Simulated time ${clockHHMM}, ${hours}h ${mins}m elapsed`;
}

export interface SimulationTimelineBucket {
  index: number;
  startMinutes: number;
  endMinutes: number;
  label: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  total: number;
}

export interface SimulationDashboardStats {
  reportsReceived: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  needsVerification: number;
  mergedClusters: number;
  mergedReports: number;
  rejected: number;
  averageWaitSimMinutes: number;
  liveGeminiMessages: number;
  recordedReplayMessages: number;
  liveFallbackMessages: number;
  timelineBuckets: SimulationTimelineBucket[];
}

function getBucketIndex(
  offsetMinutes: number,
  bucketMinutes: number,
  bucketCount: number
): number {
  const clamped = Math.max(0, Math.min(SIMULATION_TOTAL_MINUTES, offsetMinutes));
  const rawIndex = Math.floor(clamped / bucketMinutes);
  return Math.min(bucketCount - 1, Math.max(0, rawIndex));
}

export function buildSimulationTimelineBuckets(
  reports: readonly StoredReport[],
  totalMinutes = SIMULATION_TOTAL_MINUTES,
  bucketMinutes = 30
): SimulationTimelineBucket[] {
  const bucketCount = Math.max(1, Math.ceil(totalMinutes / bucketMinutes));
  const buckets: SimulationTimelineBucket[] = [];

  for (let i = 0; i < bucketCount; i++) {
    const startMinutes = i * bucketMinutes;
    const endMinutes = Math.min(totalMinutes, (i + 1) * bucketMinutes);
    const startLabel = formatNightClockHHMM(startMinutes);
    const endLabel =
      i === bucketCount - 1
        ? `${String((SIMULATION_NIGHT_START_HOUR + Math.floor(totalMinutes / 60)) % 24).padStart(2, "0")}:00`
        : formatNightClockHHMM(endMinutes);
    buckets.push({
      index: i,
      startMinutes,
      endMinutes,
      label: `${startLabel}-${endLabel}`,
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      total: 0,
    });
  }

  for (const report of reports) {
    if (report.report_origin !== "simulation") {
      continue;
    }

    const entries =
      report.members.length > 0 ? report.members : [report];

    for (const entry of entries) {
      if (
        "report_origin" in entry &&
        entry.report_origin !== "simulation"
      ) {
        continue;
      }

      const offset =
        entry.simulation_offset_minutes ?? report.simulation_offset_minutes;
      if (offset === null || offset === undefined) {
        continue;
      }

      const urgency: Urgency =
        ("operator_overrides" in entry && entry.operator_overrides?.urgency) ||
        entry.final_urgency ||
        entry.prioritization?.urgency ||
        entry.extraction?.urgency ||
        report.final_urgency ||
        "low";

      const idx = getBucketIndex(offset, bucketMinutes, bucketCount);
      const bucket = buckets[idx];
      if (!bucket) {
        continue;
      }
      bucket[urgency] += 1;
      bucket.total += 1;
    }
  }

  return buckets;
}

/**
 * Pure aggregation over simulation-origin reports to drive the Simulate Night
 * counters, unreviewed wait metric (simulated minutes), and 30-min timeline.
 */
export function computeSimulationDashboardStats(
  reports: readonly StoredReport[],
  currentSimMinutes: number
): SimulationDashboardStats {
  const simNow = Math.max(
    0,
    Math.min(SIMULATION_TOTAL_MINUTES, currentSimMinutes)
  );

  let reportsReceived = 0;
  let critical = 0;
  let high = 0;
  let medium = 0;
  let low = 0;
  let needsVerification = 0;
  let mergedClusters = 0;
  let mergedReports = 0;
  let rejected = 0;
  let liveGeminiMessages = 0;
  let recordedReplayMessages = 0;
  let liveFallbackMessages = 0;

  let waitSum = 0;
  let waitCount = 0;

  for (const report of reports) {
    const members =
      report.members.length > 0
        ? report.members.filter((m) => m.report_origin === "simulation")
        : report.report_origin === "simulation"
          ? [report]
          : [];

    if (members.length === 0) {
      continue;
    }

    reportsReceived += members.length;

    for (const member of members) {
      const simMode = member.simulation_mode ?? report.simulation_mode;
      if (simMode === "live_ai") {
        liveGeminiMessages += 1;
      } else if (simMode === "live_fallback_replay") {
        liveFallbackMessages += 1;
      } else {
        recordedReplayMessages += 1;
      }

      const arrivedAt =
        member.simulation_offset_minutes ?? report.simulation_offset_minutes;
      if (arrivedAt !== null && arrivedAt !== undefined) {
        const clusterReviewed =
          report.verification_status === "confirmed" ||
          report.verification_status === "edited" ||
          report.verification_status === "rejected";
        const memberReviewed =
          member.verification_status === "confirmed" ||
          member.verification_status === "edited" ||
          member.verification_status === "rejected";
        const isReviewed = clusterReviewed || memberReviewed;
        const reviewedAt = isReviewed
          ? (member.reviewed_sim_minutes ??
            report.reviewed_sim_minutes ??
            simNow)
          : simNow;
        waitSum += Math.max(0, reviewedAt - arrivedAt);
        waitCount += 1;
      }
    }

    if (report.report_origin !== "simulation") {
      continue;
    }

    if (report.verification_status === "rejected") {
      rejected += 1;
      continue;
    }

    if (report.verification_status === "needs_verification") {
      needsVerification += 1;
    }

    if (report.merged || report.member_report_ids.length > 1) {
      mergedClusters += 1;
      mergedReports += Math.max(2, report.member_report_ids.length);
    }

    const effective = getEffectiveFields(report);
    if (effective) {
      if (effective.urgency === "critical") critical += 1;
      else if (effective.urgency === "high") high += 1;
      else if (effective.urgency === "medium") medium += 1;
      else low += 1;
    }
  }

  const averageWaitSimMinutes =
    waitCount > 0 ? Number((waitSum / waitCount).toFixed(1)) : 0;

  return {
    reportsReceived,
    critical,
    high,
    medium,
    low,
    needsVerification,
    mergedClusters,
    mergedReports,
    rejected,
    averageWaitSimMinutes,
    liveGeminiMessages,
    recordedReplayMessages,
    liveFallbackMessages,
    timelineBuckets: buildSimulationTimelineBuckets(reports),
  };
}

export { NIGHT_SCENARIO_MESSAGES, SIMULATION_TOTAL_MINUTES };
