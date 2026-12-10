"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { buildDeterministicBatchPlan } from "@/lib/capabilities";
import {
  NIGHT_SCENARIO_MESSAGES,
  nightOffsetToIso,
  type NightScenarioItem,
} from "@/data/night-scenario";
import {
  advanceSimulationTick,
  chunkSameMinuteBatches,
  computeSimulationDashboardStats,
  createSimulationState,
  formatSimulatedClock,
  getRecordedItemByScenarioId,
  getRecordedNightFixture,
  pauseSimulation,
  playSimulation,
  resetSimulationState,
  resumeSimulation,
  setSimulationMode,
  setSimulationSpeed,
  stepToNextMessage,
  type SimulationDashboardStats,
  type SimulationDataMode,
  type SimulationEngineState,
  type SimulationSpeed,
} from "@/lib/simulation";
import {
  EMPTY_STORED_STATE,
  STORAGE_KEY,
  applyTriageResponseToReports,
  clearSimulationReports,
  clearStoredState,
  confirmReport,
  editReport,
  getEffectiveFields,
  getVerifiedLocations,
  groupAndSortReports,
  loadStoredState,
  rejectReport,
  removeReportOperatorPin,
  reportsToPlannerInputs,
  restoreReport,
  saveStoredState,
  setReportOperatorPin,
  toExistingClusterSummaries,
  unmergeClusterReport,
  type GroupedReports,
  type LastRunSummary,
  type OperatorOverrides,
  type QueueFilter,
  type SimulationItemMeta,
  type StoredReport,
  type StoredState,
} from "@/lib/store";
import type { PlannerMode, PlannerOutput } from "@/schemas/agents";
import {
  PlanResponseSchema,
  TriageResponseSchema,
  type TriageResponse,
  type TriageResultItem,
} from "@/schemas/api";

export type ConsoleTab = "triage" | "map" | "trust";

interface ReportsContextValue {
  reports: StoredReport[];
  verifiedLocations: ReturnType<typeof getVerifiedLocations>;
  grouped: GroupedReports;
  plans: PlannerOutput[];
  plannerMode: PlannerMode;
  planFallbackReason: string | null;
  planAnnouncement: string;
  isPlanning: boolean;
  filter: QueueFilter;
  setFilter: (next: QueueFilter) => void;
  lastRunSummary: LastRunSummary | null;
  statusAnnouncement: string;
  isLoaded: boolean;
  isSubmitting: boolean;
  retryingId: string | null;
  submitError: string | null;
  clearSubmitError: () => void;
  submitMessages: (messages: string[]) => Promise<boolean>;
  retryFailedReport: (reportId: string) => Promise<void>;
  confirmReportById: (reportId: string) => void;
  editReportById: (reportId: string, overrides: OperatorOverrides) => void;
  rejectReportById: (reportId: string) => void;
  restoreReportById: (reportId: string) => void;
  unmergeReportById: (reportId: string) => void;
  clearAllReports: () => void;
  // Phase 11a Simulation state & controls
  simState: SimulationEngineState;
  simStats: SimulationDashboardStats;
  simClockLabel: string;
  simAnnouncement: string;
  simFallbackNotice: string | null;
  simIsProcessingLive: boolean;
  highlightedReportIds: readonly string[];
  playSimulationNow: () => void;
  pauseSimulationNow: () => void;
  resumeSimulationNow: () => void;
  resetSimulationNow: () => void;
  stepSimulationNow: () => void;
  changeSimulationSpeed: (speed: SimulationSpeed) => void;
  changeSimulationMode: (mode: SimulationDataMode) => void;
  clearSimulationOnly: () => void;
  // Phase 11d Verified Map state & actions
  activeConsoleTab: ConsoleTab;
  setActiveConsoleTab: (tab: ConsoleTab) => void;
  pinningReportId: string | null;
  startPinOnMap: (reportId: string) => void;
  cancelPinOnMap: () => void;
  pinReportLocationById: (
    reportId: string,
    pin: { lat: number; lng: number }
  ) => { ok: true } | { ok: false; error: string };
  removeReportPinById: (reportId: string) => void;
  focusReportCardById: (reportId: string) => void;
}

const ReportsContext = createContext<ReportsContextValue | null>(null);

let cachedRaw: string | null = null;
let cachedState: StoredState = EMPTY_STORED_STATE;
let hasReadStorage = false;
const storeListeners = new Set<() => void>();

function emitStoreChange(): void {
  for (const listener of storeListeners) {
    listener();
  }
}

function getClientSnapshot(): StoredState {
  if (typeof window === "undefined") {
    return EMPTY_STORED_STATE;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!hasReadStorage || raw !== cachedRaw) {
      hasReadStorage = true;
      cachedRaw = raw;
      cachedState = loadStoredState();
    }
  } catch {
    if (!hasReadStorage) {
      hasReadStorage = true;
      cachedState = EMPTY_STORED_STATE;
    }
  }
  return cachedState;
}

function getServerSnapshot(): StoredState {
  return EMPTY_STORED_STATE;
}

function subscribeToStore(listener: () => void): () => void {
  storeListeners.add(listener);
  if (typeof window !== "undefined") {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) {
        hasReadStorage = false;
        listener();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      storeListeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }
  return () => {
    storeListeners.delete(listener);
  };
}

function writeAndCommitState(nextState: StoredState): void {
  cachedState = nextState;
  hasReadStorage = true;
  saveStoredState(nextState);
  try {
    cachedRaw =
      typeof window !== "undefined"
        ? window.localStorage.getItem(STORAGE_KEY)
        : null;
  } catch {
    cachedRaw = null;
  }
  emitStoreChange();
}

function clearAndCommitState(): void {
  cachedState = EMPTY_STORED_STATE;
  cachedRaw = null;
  hasReadStorage = true;
  clearStoredState();
  emitStoreChange();
}

const emptySubscribe = () => () => {};

function buildScenarioUuidToIdMap(): Map<string, string> {
  const fixture = getRecordedNightFixture();
  const map = new Map<string, string>();
  for (const entry of fixture.items) {
    map.set(entry.result.messageId, entry.scenarioId);
  }
  return map;
}

async function parseErrorResponse(response: Response): Promise<string> {
  if (response.status === 429) {
    const retryHeader = response.headers.get("retry-after")?.trim();
    const retrySeconds =
      retryHeader && /^\d+$/.test(retryHeader) ? retryHeader : "60";
    return `Rate limit reached (HTTP 429). Please retry after ${retrySeconds} seconds. Existing reports are preserved.`;
  }

  try {
    const data = (await response.json()) as {
      message?: unknown;
      details?: Array<{ path?: string; message?: string }>;
    };
    if (Array.isArray(data.details) && data.details.length > 0) {
      const firstDetail = data.details[0]?.message;
      if (typeof firstDetail === "string" && firstDetail.trim().length > 0) {
        return `${firstDetail} (HTTP ${response.status}). Existing reports are preserved.`;
      }
    }
    if (typeof data.message === "string" && data.message.trim().length > 0) {
      return `${data.message} (HTTP ${response.status}). Existing reports are preserved.`;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }

  return `Request failed with status ${response.status}. Existing reports are preserved.`;
}

function shouldFallbackLiveItemToRecorded(
  item: TriageResultItem
): { fallback: boolean; reason: string | null } {
  if ("error" in item) {
    return {
      fallback: true,
      reason: item.errorCode ?? "EXTRACTION_FAILED",
    };
  }
  const extReason = item.extraction.fallback_reason;
  const prioReason = item.prioritization?.fallback_reason;

  if (
    extReason === "GLOBAL_QUOTA_SOFT_CAP" ||
    prioReason === "GLOBAL_QUOTA_SOFT_CAP"
  ) {
    return { fallback: true, reason: "GLOBAL_QUOTA_SOFT_CAP" };
  }
  if (
    extReason === "GEMINI_RATE_LIMITED" ||
    prioReason === "GEMINI_RATE_LIMITED"
  ) {
    return { fallback: true, reason: "GEMINI_RATE_LIMITED" };
  }
  if (item.extraction.extraction_mode !== "gemini") {
    return {
      fallback: true,
      reason: extReason ?? "LIVE_FALLBACK",
    };
  }
  return { fallback: false, reason: null };
}

function formatLiveFallbackBannerReason(code: string): string {
  if (code === "GLOBAL_QUOTA_SOFT_CAP") {
    return "Global Gemini quota soft cap reached. Switched affected simulated message(s) to recorded replay results.";
  }
  if (code === "RATE_LIMITED_429" || code === "GEMINI_RATE_LIMITED") {
    return "AI API rate limit (429) reached during simulation. Switched affected message(s) to recorded replay results.";
  }
  return "Live AI service unavailable for some simulated message(s). Switched affected message(s) to recorded replay results.";
}

export function ReportsProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(
    subscribeToStore,
    getClientSnapshot,
    getServerSnapshot
  );
  const isLoaded = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [filter, setFilter] = useState<QueueFilter>("all");
  const [activeConsoleTab, setActiveConsoleTab] = useState<ConsoleTab>("triage");
  const [pinningReportId, setPinningReportId] = useState<string | null>(null);
  const pendingFocusCardIdRef = useRef<string | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const [planAnnouncement, setPlanAnnouncement] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [simState, setSimState] = useState<SimulationEngineState>(() =>
    createSimulationState({ speed: 1, mode: "replay" })
  );
  const [simAnnouncement, setSimAnnouncement] = useState("");
  const [simFallbackNotice, setSimFallbackNotice] = useState<string | null>(
    null
  );
  const [simIsProcessingLive, setSimIsProcessingLive] = useState(false);
  const [highlightedReportIds, setHighlightedReportIds] = useState<string[]>(
    []
  );

  const simStateRef = useRef<SimulationEngineState>(simState);
  const simEpochRef = useRef(0);
  const liveQueueRef = useRef<NightScenarioItem[][]>([]);
  const liveDrainingRef = useRef(false);
  const highlightTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const scenarioUuidToIdRef = useRef<Map<string, string> | null>(null);

  const getScenarioUuidMap = useCallback(() => {
    if (!scenarioUuidToIdRef.current) {
      scenarioUuidToIdRef.current = buildScenarioUuidToIdMap();
    }
    return scenarioUuidToIdRef.current;
  }, []);

  const submittingRef = useRef(false);
  const retryingRef = useRef(false);
  const planSeqRef = useRef(0);

  const clearAllHighlights = useCallback(() => {
    for (const timer of highlightTimersRef.current.values()) {
      clearTimeout(timer);
    }
    highlightTimersRef.current.clear();
    setHighlightedReportIds([]);
  }, []);

  const announceCriticalSimulatedReports = useCallback(
    (previousReports: readonly StoredReport[], nextReports: readonly StoredReport[]) => {
      const prevIds = new Set(previousReports.map((r) => r.id));
      const criticalArrivals: Array<{ id: string; location: string | null }> = [];

      for (const report of nextReports) {
        if (report.report_origin !== "simulation") {
          continue;
        }
        const effective = getEffectiveFields(report);
        if (!effective || effective.urgency !== "critical") {
          continue;
        }
        const isBrandNewCard = !prevIds.has(report.id);
        const existingBefore = !isBrandNewCard
          ? previousReports.find((p) => p.id === report.id)
          : undefined;
        const grewByMerge =
          Boolean(existingBefore) &&
          report.members.length > (existingBefore?.members.length ?? 0);

        if (isBrandNewCard || grewByMerge) {
          criticalArrivals.push({
            id: report.id,
            location: effective.location,
          });
        }
      }

      if (criticalArrivals.length === 0) {
        return;
      }

      const newest = criticalArrivals[0]!;
      const locText = newest.location ? ` at ${newest.location}` : "";
      setSimAnnouncement(
        criticalArrivals.length === 1
          ? `New critical simulated report received${locText}.`
          : `${criticalArrivals.length} new critical simulated reports received${locText}.`
      );

      for (const arrival of criticalArrivals) {
        const existingTimer = highlightTimersRef.current.get(arrival.id);
        if (existingTimer) {
          clearTimeout(existingTimer);
        }
        setHighlightedReportIds((prev) =>
          prev.includes(arrival.id) ? prev : [...prev, arrival.id]
        );
        const timer = setTimeout(() => {
          highlightTimersRef.current.delete(arrival.id);
          setHighlightedReportIds((prev) =>
            prev.filter((id) => id !== arrival.id)
          );
        }, 2500);
        highlightTimersRef.current.set(arrival.id, timer);
      }
    },
    []
  );

  const clearSubmitError = useCallback(() => {
    setSubmitError(null);
  }, []);

  const refreshPlanFromServer = useCallback(async (nextReports: StoredReport[]) => {
    const seq = ++planSeqRef.current;
    const plannerInputs = reportsToPlannerInputs(nextReports);
    if (plannerInputs.length === 0) {
      setPlanAnnouncement("Response plan cleared.");
      setIsPlanning(false);
      return;
    }

    setIsPlanning(true);
    try {
      const response = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clusters: plannerInputs }),
      });

      if (seq !== planSeqRef.current) {
        return;
      }
      if (!response.ok) {
        setPlanAnnouncement("Response plan updated using deterministic rules.");
        return;
      }

      const rawJson: unknown = await response.json();
      const parsed = PlanResponseSchema.safeParse(rawJson);
      if (!parsed.success || seq !== planSeqRef.current) {
        setPlanAnnouncement("Response plan updated using deterministic rules.");
        return;
      }

      const latest = getClientSnapshot();
      writeAndCommitState({
        ...latest,
        version: 4,
        plans: parsed.data.plans,
        plannerSummary: {
          planner_mode: parsed.data.planner_mode,
          cluster_count: parsed.data.plans.length,
          fallback_reason: parsed.data.fallback_reason,
        },
      });
      setPlanAnnouncement(
        `Response plan updated (${parsed.data.plans.length} active clusters).`
      );
    } catch {
      if (seq === planSeqRef.current) {
        setPlanAnnouncement("Response plan updated using deterministic rules.");
      }
    } finally {
      if (seq === planSeqRef.current) {
        setIsPlanning(false);
      }
    }
  }, []);

  const commitReportsWithLocalPlan = useCallback(
    (
      nextReports: StoredReport[],
      lastRunSummary: LastRunSummary | null,
      triggerServerRefresh = true
    ) => {
      const localInputs = reportsToPlannerInputs(nextReports);
      const localPlans = buildDeterministicBatchPlan(localInputs);
      writeAndCommitState({
        version: 4,
        reports: nextReports,
        lastRunSummary,
        plans: localPlans,
        plannerSummary: {
          planner_mode: "fallback",
          cluster_count: localPlans.length,
          fallback_reason: null,
        },
      });
      if (triggerServerRefresh) {
        void refreshPlanFromServer(nextReports);
      }
    },
    [refreshPlanFromServer]
  );

  const commitSimulatedTriageResults = useCallback(
    (
      itemsToCommit: Array<{
        scenarioItem: NightScenarioItem;
        result: TriageResultItem;
        modeTag: "replay" | "live_ai" | "live_fallback_replay";
        fallbackReason: string | null;
        model: string;
        promptVersion: string;
      }>,
      usedFallbackBannerReason: string | null
    ) => {
      if (itemsToCommit.length === 0) {
        return;
      }
      const latest = getClientSnapshot();
      const responsePayload: TriageResponse = {
        results: itemsToCommit.map((x) => x.result),
        promptVersion: itemsToCommit[0]!.promptVersion,
        model: itemsToCommit[0]!.model,
        fallback_used: itemsToCommit.some(
          (x) =>
            "error" in x.result ||
            x.result.extraction.extraction_mode !== "gemini"
        ),
        summary: {
          gemini: itemsToCommit.filter(
            (x) =>
              !("error" in x.result) &&
              x.result.extraction.extraction_mode === "gemini"
          ).length,
          fallback: itemsToCommit.filter(
            (x) =>
              "error" in x.result ||
              x.result.extraction.extraction_mode !== "gemini"
          ).length,
        },
      };

      const simMetaByIndex: SimulationItemMeta[] = itemsToCommit.map((x) => ({
        report_origin: "simulation",
        simulation_id: x.scenarioItem.id,
        simulation_mode: x.modeTag,
        simulation_offset_minutes: x.scenarioItem.offsetMinutes,
        simulation_fallback_reason: x.fallbackReason,
      }));
      const receivedAtByIndex: string[] = itemsToCommit.map((x) =>
        nightOffsetToIso(x.scenarioItem.offsetMinutes)
      );

      const batch = applyTriageResponseToReports(
        latest.reports,
        responsePayload,
        new Date(),
        simMetaByIndex,
        receivedAtByIndex,
        getScenarioUuidMap()
      );
      const localPlans = buildDeterministicBatchPlan(
        reportsToPlannerInputs(batch.reports)
      );

      writeAndCommitState({
        version: 4,
        reports: batch.reports,
        lastRunSummary: latest.lastRunSummary,
        plans: localPlans,
        plannerSummary: {
          planner_mode: "fallback",
          cluster_count: localPlans.length,
          fallback_reason: null,
        },
      });

      if (usedFallbackBannerReason) {
        setSimFallbackNotice(
          formatLiveFallbackBannerReason(usedFallbackBannerReason)
        );
      }

      announceCriticalSimulatedReports(latest.reports, batch.reports);
    },
    [announceCriticalSimulatedReports, getScenarioUuidMap]
  );

  const ingestReplayItems = useCallback(
    (released: readonly NightScenarioItem[]) => {
      if (released.length === 0) {
        return;
      }
      const mapped = released
        .map((scenarioItem) => {
          const rec = getRecordedItemByScenarioId(scenarioItem.id);
          if (!rec) {
            return null;
          }
          return {
            scenarioItem,
            result: rec.result,
            modeTag: "replay" as const,
            fallbackReason: null,
            model: rec.model,
            promptVersion: rec.promptVersion,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      commitSimulatedTriageResults(mapped, null);
    },
    [commitSimulatedTriageResults]
  );

  const fallbackBatchToRecorded = useCallback(
    (batch: readonly NightScenarioItem[], reasonCode: string) => {
      const mapped = batch
        .map((scenarioItem) => {
          const rec = getRecordedItemByScenarioId(scenarioItem.id);
          if (!rec) {
            return null;
          }
          return {
            scenarioItem,
            result: rec.result,
            modeTag: "live_fallback_replay" as const,
            fallbackReason: reasonCode,
            model: rec.model,
            promptVersion: rec.promptVersion,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      commitSimulatedTriageResults(mapped, reasonCode);
    },
    [commitSimulatedTriageResults]
  );

  const drainLiveQueue = useCallback(async () => {
    if (liveDrainingRef.current) {
      return;
    }
    liveDrainingRef.current = true;
    setSimIsProcessingLive(true);

    try {
      while (liveQueueRef.current.length > 0) {
        const batch = liveQueueRef.current.shift()!;
        const epochAtStart = simEpochRef.current;

        const latestBefore = getClientSnapshot();
        const existingClusters = toExistingClusterSummaries(latestBefore.reports);

        try {
          const response = await fetch("/api/triage", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              messages: batch.map((item) => item.message),
              existing_clusters: existingClusters,
            }),
          });

          if (epochAtStart !== simEpochRef.current) {
            break;
          }

          if (!response.ok) {
            const reasonCode =
              response.status === 429
                ? "RATE_LIMITED_429"
                : `HTTP_${response.status}`;
            fallbackBatchToRecorded(batch, reasonCode);
            continue;
          }

          const rawJson: unknown = await response.json();
          const parsed = TriageResponseSchema.safeParse(rawJson);
          if (!parsed.success || epochAtStart !== simEpochRef.current) {
            if (epochAtStart !== simEpochRef.current) {
              break;
            }
            fallbackBatchToRecorded(batch, "INVALID_RESPONSE");
            continue;
          }

          let detectedFallbackBanner: string | null = null;
          const resolvedItems = batch.map((scenarioItem, idx) => {
            const liveItem = parsed.data.results[idx];
            if (!liveItem) {
              const rec = getRecordedItemByScenarioId(scenarioItem.id)!;
              detectedFallbackBanner = detectedFallbackBanner ?? "MISSING_ITEM";
              return {
                scenarioItem,
                result: rec.result,
                modeTag: "live_fallback_replay" as const,
                fallbackReason: "MISSING_ITEM",
                model: rec.model,
                promptVersion: rec.promptVersion,
              };
            }

            const check = shouldFallbackLiveItemToRecorded(liveItem);
            if (check.fallback) {
              const rec = getRecordedItemByScenarioId(scenarioItem.id);
              const reasonCode = check.reason ?? "LIVE_FALLBACK";
              detectedFallbackBanner = detectedFallbackBanner ?? reasonCode;
              if (rec) {
                return {
                  scenarioItem,
                  result: rec.result,
                  modeTag: "live_fallback_replay" as const,
                  fallbackReason: reasonCode,
                  model: rec.model,
                  promptVersion: rec.promptVersion,
                };
              }
            }

            return {
              scenarioItem,
              result: liveItem,
              modeTag: "live_ai" as const,
              fallbackReason: null,
              model: parsed.data.model,
              promptVersion: parsed.data.promptVersion,
            };
          });

          commitSimulatedTriageResults(resolvedItems, detectedFallbackBanner);
        } catch {
          if (epochAtStart !== simEpochRef.current) {
            break;
          }
          fallbackBatchToRecorded(batch, "NETWORK_ERROR");
        }
      }
    } finally {
      liveDrainingRef.current = false;
      setSimIsProcessingLive(false);
    }
  }, [commitSimulatedTriageResults, fallbackBatchToRecorded]);

  const dispatchReleasedScenarioItems = useCallback(
    (released: readonly NightScenarioItem[], mode: SimulationDataMode) => {
      if (released.length === 0) {
        return;
      }
      if (mode === "replay") {
        ingestReplayItems(released);
        return;
      }
      const batches = chunkSameMinuteBatches(released, 3);
      liveQueueRef.current.push(...batches);
      void drainLiveQueue();
    },
    [drainLiveQueue, ingestReplayItems]
  );

  const commitSimTransition = useCallback(
    (nextState: SimulationEngineState, newlyReleased: readonly NightScenarioItem[]) => {
      simStateRef.current = nextState;
      setSimState(nextState);
      if (newlyReleased.length > 0) {
        dispatchReleasedScenarioItems(newlyReleased, nextState.mode);
      }
    },
    [dispatchReleasedScenarioItems]
  );

  const playSimulationNow = useCallback(() => {
    const curr = simStateRef.current;
    if (curr.status === "idle" || curr.status === "finished") {
      simEpochRef.current += 1;
      liveQueueRef.current = [];
      clearAllHighlights();
      setSimFallbackNotice(null);
      if (curr.status === "finished") {
        const latest = getClientSnapshot();
        const cleaned = clearSimulationReports(latest.reports);
        const localPlans = buildDeterministicBatchPlan(
          reportsToPlannerInputs(cleaned)
        );
        writeAndCommitState({
          version: 4,
          reports: cleaned,
          lastRunSummary: latest.lastRunSummary,
          plans: localPlans,
          plannerSummary: {
            planner_mode: "fallback",
            cluster_count: localPlans.length,
            fallback_reason: null,
          },
        });
      }
    }
    const res = playSimulation(curr, NIGHT_SCENARIO_MESSAGES, Date.now());
    commitSimTransition(res.state, res.newlyReleased);
  }, [clearAllHighlights, commitSimTransition]);

  const pauseSimulationNow = useCallback(() => {
    const res = pauseSimulation(
      simStateRef.current,
      NIGHT_SCENARIO_MESSAGES,
      Date.now()
    );
    commitSimTransition(res.state, res.newlyReleased);
  }, [commitSimTransition]);

  const resumeSimulationNow = useCallback(() => {
    const res = resumeSimulation(
      simStateRef.current,
      NIGHT_SCENARIO_MESSAGES,
      Date.now()
    );
    commitSimTransition(res.state, res.newlyReleased);
  }, [commitSimTransition]);

  const stepSimulationNow = useCallback(() => {
    const res = stepToNextMessage(
      simStateRef.current,
      NIGHT_SCENARIO_MESSAGES,
      Date.now()
    );
    commitSimTransition(res.state, res.newlyReleased);
  }, [commitSimTransition]);

  const changeSimulationSpeed = useCallback(
    (speed: SimulationSpeed) => {
      const res = setSimulationSpeed(
        simStateRef.current,
        speed,
        NIGHT_SCENARIO_MESSAGES,
        Date.now()
      );
      commitSimTransition(res.state, res.newlyReleased);
    },
    [commitSimTransition]
  );

  const changeSimulationMode = useCallback((mode: SimulationDataMode) => {
    const next = setSimulationMode(simStateRef.current, mode);
    simStateRef.current = next;
    setSimState(next);
  }, []);

  const clearSimulationOnly = useCallback(() => {
    simEpochRef.current += 1;
    liveQueueRef.current = [];
    clearAllHighlights();
    setSimFallbackNotice(null);

    const reset = resetSimulationState(simStateRef.current);
    simStateRef.current = reset;
    setSimState(reset);

    const latest = getClientSnapshot();
    const surviving = clearSimulationReports(latest.reports);
    const localPlans = buildDeterministicBatchPlan(
      reportsToPlannerInputs(surviving)
    );
    writeAndCommitState({
      version: 4,
      reports: surviving,
      lastRunSummary: surviving.length === 0 ? null : latest.lastRunSummary,
      plans: localPlans,
      plannerSummary:
        surviving.length === 0
          ? null
          : {
              planner_mode: "fallback",
              cluster_count: localPlans.length,
              fallback_reason: null,
            },
    });
    setSimAnnouncement("Simulated reports cleared. Operator reports preserved.");
  }, [clearAllHighlights]);

  const resetSimulationNow = useCallback(() => {
    clearSimulationOnly();
  }, [clearSimulationOnly]);

  // Periodic timer loop while simulation status === "running"
  useEffect(() => {
    if (simState.status !== "running") {
      return;
    }
    const intervalMs = simState.speed >= 20 ? 25 : simState.speed >= 5 ? 50 : 100;
    const id = setInterval(() => {
      const res = advanceSimulationTick(
        simStateRef.current,
        NIGHT_SCENARIO_MESSAGES,
        Date.now()
      );
      commitSimTransition(res.state, res.newlyReleased);
    }, intervalMs);

    return () => {
      clearInterval(id);
    };
  }, [simState.status, simState.speed, commitSimTransition]);

  useEffect(() => {
    return () => {
      clearAllHighlights();
    };
  }, [clearAllHighlights]);

  const submitMessages = useCallback(
    async (messages: string[]): Promise<boolean> => {
      if (submittingRef.current || messages.length === 0) {
        return false;
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      setSubmitError(null);

      try {
        const snapshotBefore = getClientSnapshot();
        const existingClusters = toExistingClusterSummaries(
          snapshotBefore.reports
        );
        const response = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages,
            existing_clusters: existingClusters,
          }),
        });

        if (!response.ok) {
          const errMessage = await parseErrorResponse(response);
          setSubmitError(errMessage);
          return false;
        }

        const rawJson: unknown = await response.json();
        const parsed = TriageResponseSchema.safeParse(rawJson);
        if (!parsed.success) {
          setSubmitError(
            "Received an unexpected response format from the server. Existing reports are preserved."
          );
          return false;
        }

        const current = getClientSnapshot();
        const batch = applyTriageResponseToReports(current.reports, parsed.data);
        writeAndCommitState({
          version: 4,
          reports: batch.reports,
          lastRunSummary: batch.lastRunSummary,
          plans: batch.plans,
          plannerSummary: batch.plannerSummary,
        });
        if (existingClusters.length > 0 || !parsed.data.plans) {
          void refreshPlanFromServer(batch.reports);
        } else {
          setPlanAnnouncement(
            `Response plan updated (${batch.plans.length} active clusters).`
          );
        }
        setStatusAnnouncement(
          `Processed ${parsed.data.results.length} ${
            parsed.data.results.length === 1 ? "report" : "reports"
          }.`
        );
        return true;
      } catch {
        setSubmitError(
          "Network error while contacting the triage API. Existing reports are preserved."
        );
        return false;
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [refreshPlanFromServer]
  );

  const retryFailedReport = useCallback(async (reportId: string): Promise<void> => {
    if (retryingRef.current || submittingRef.current) {
      return;
    }

    const current = getClientSnapshot();
    const target = current.reports.find((item) => item.id === reportId);
    if (!target || !target.maskedText.trim()) {
      setSubmitError(
        "Cannot retry an empty sanitized message. Existing reports are preserved."
      );
      return;
    }

    retryingRef.current = true;
    setRetryingId(reportId);
    setSubmitError(null);

    try {
      const existingClusters = toExistingClusterSummaries(current.reports);
      const response = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [target.maskedText],
          existing_clusters: existingClusters,
        }),
      });

      if (!response.ok) {
        const errMessage = await parseErrorResponse(response);
        setSubmitError(errMessage);
        return;
      }

      const rawJson: unknown = await response.json();
      const parsed = TriageResponseSchema.safeParse(rawJson);
      if (!parsed.success || parsed.data.results.length === 0) {
        setSubmitError(
          "Received an unexpected retry response from the server. Existing reports are preserved."
        );
        return;
      }

      const latest = getClientSnapshot();
      const withoutFailed = latest.reports.filter((item) => item.id !== reportId);
      const next = applyTriageResponseToReports(withoutFailed, parsed.data);
      writeAndCommitState({
        version: 4,
        reports: next.reports,
        lastRunSummary: next.lastRunSummary,
        plans: next.plans,
        plannerSummary: next.plannerSummary,
      });
      if (withoutFailed.length > 0 || !parsed.data.plans) {
        void refreshPlanFromServer(next.reports);
      }
      setStatusAnnouncement("Retried report processed.");
    } catch {
      setSubmitError(
        "Network error while retrying message. Existing reports are preserved."
      );
    } finally {
      retryingRef.current = false;
      setRetryingId(null);
    }
  }, [refreshPlanFromServer]);

  const confirmReportById = useCallback(
    (reportId: string) => {
      const latest = getClientSnapshot();
      const simMin = Math.floor(simStateRef.current.elapsedSimMinutes);
      const nextReports = latest.reports.map((item) =>
        item.id === reportId
          ? confirmReport(
              item,
              undefined,
              item.report_origin === "simulation" ? simMin : undefined
            )
          : item
      );
      const target = nextReports.find((r) => r.id === reportId);
      const onlyReplayMode =
        target?.report_origin === "simulation" &&
        simStateRef.current.mode === "replay";
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        !onlyReplayMode
      );
      setStatusAnnouncement("Report confirmed as verified by operator.");
    },
    [commitReportsWithLocalPlan]
  );

  const editReportById = useCallback(
    (reportId: string, overrides: OperatorOverrides) => {
      const latest = getClientSnapshot();
      const simMin = Math.floor(simStateRef.current.elapsedSimMinutes);
      const nextReports = latest.reports.map((item) =>
        item.id === reportId
          ? editReport(
              item,
              overrides,
              undefined,
              item.report_origin === "simulation" ? simMin : undefined
            )
          : item
      );
      const target = nextReports.find((r) => r.id === reportId);
      const onlyReplayMode =
        target?.report_origin === "simulation" &&
        simStateRef.current.mode === "replay";
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        !onlyReplayMode
      );
      setStatusAnnouncement("Report updated and marked as edited by operator.");
    },
    [commitReportsWithLocalPlan]
  );

  const rejectReportById = useCallback(
    (reportId: string) => {
      const latest = getClientSnapshot();
      const simMin = Math.floor(simStateRef.current.elapsedSimMinutes);
      const nextReports = latest.reports.map((item) =>
        item.id === reportId
          ? rejectReport(
              item,
              undefined,
              item.report_origin === "simulation" ? simMin : undefined
            )
          : item
      );
      const target = nextReports.find((r) => r.id === reportId);
      const onlyReplayMode =
        target?.report_origin === "simulation" &&
        simStateRef.current.mode === "replay";
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        !onlyReplayMode
      );
      setPinningReportId((prev) => (prev === reportId ? null : prev));
      setStatusAnnouncement("Report rejected and moved to Rejected list.");
    },
    [commitReportsWithLocalPlan]
  );

  const restoreReportById = useCallback(
    (reportId: string) => {
      const latest = getClientSnapshot();
      const nextReports = latest.reports.map((item) =>
        item.id === reportId ? restoreReport(item) : item
      );
      const target = nextReports.find((r) => r.id === reportId);
      const onlyReplayMode =
        target?.report_origin === "simulation" &&
        simStateRef.current.mode === "replay";
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        !onlyReplayMode
      );
      setStatusAnnouncement("Report restored to active queue.");
    },
    [commitReportsWithLocalPlan]
  );

  const unmergeReportById = useCallback(
    (reportId: string) => {
      const latest = getClientSnapshot();
      const target = latest.reports.find(
        (r) => r.id === reportId || r.cluster_id === reportId
      );
      const nextReports = unmergeClusterReport(latest.reports, reportId);
      const onlyReplayMode =
        target?.report_origin === "simulation" &&
        simStateRef.current.mode === "replay";
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        !onlyReplayMode
      );
      setPinningReportId((prev) => (prev === reportId ? null : prev));
      setStatusAnnouncement("Merged cluster split into individual reports.");
    },
    [commitReportsWithLocalPlan]
  );

  const startPinOnMap = useCallback((reportId: string) => {
    setPinningReportId(reportId);
    setActiveConsoleTab("map");
    setStatusAnnouncement(
      "Map pin placement started. Click a location on the map to pin this verified report."
    );
  }, []);

  const cancelPinOnMap = useCallback(() => {
    setPinningReportId(null);
    setStatusAnnouncement("Map pin placement cancelled.");
  }, []);

  const pinReportLocationById = useCallback(
    (
      reportId: string,
      pin: { lat: number; lng: number }
    ): { ok: true } | { ok: false; error: string } => {
      const latest = getClientSnapshot();
      const target = latest.reports.find((item) => item.id === reportId);
      if (!target) {
        return { ok: false, error: "Selected report could not be found." };
      }
      const res = setReportOperatorPin(target, pin);
      if (!res.ok) {
        return { ok: false, error: res.error };
      }

      const nextReports = latest.reports.map((item) =>
        item.id === reportId ? res.report : item
      );
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        false
      );
      setPinningReportId(null);
      setStatusAnnouncement("Manual map pin saved on verified report.");
      return { ok: true };
    },
    [commitReportsWithLocalPlan]
  );

  const removeReportPinById = useCallback(
    (reportId: string) => {
      const latest = getClientSnapshot();
      const nextReports = latest.reports.map((item) =>
        item.id === reportId ? removeReportOperatorPin(item) : item
      );
      commitReportsWithLocalPlan(
        nextReports,
        latest.lastRunSummary,
        false
      );
      setStatusAnnouncement("Manual map pin removed.");
    },
    [commitReportsWithLocalPlan]
  );

  const focusReportCardById = useCallback(
    (reportId: string) => {
      pendingFocusCardIdRef.current = reportId;
      setActiveConsoleTab("triage");
      if (filter === "needs_verification" || filter === "rejected") {
        setFilter("all");
      }
    },
    [filter]
  );

  useEffect(() => {
    if (activeConsoleTab !== "triage") {
      return;
    }
    const targetId = pendingFocusCardIdRef.current;
    if (!targetId || typeof document === "undefined") {
      return;
    }
    const cardEl = document.getElementById(`report-card-${targetId}`);
    if (!cardEl) {
      return;
    }
    pendingFocusCardIdRef.current = null;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof cardEl.scrollIntoView === "function") {
      cardEl.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "center",
      });
    }
    cardEl.focus();
  }, [activeConsoleTab, filter, state.reports]);

  const clearAllReports = useCallback(() => {
    planSeqRef.current += 1;
    simEpochRef.current += 1;
    liveQueueRef.current = [];
    clearAllHighlights();
    const reset = resetSimulationState(simStateRef.current);
    simStateRef.current = reset;
    setSimState(reset);
    setSimFallbackNotice(null);
    setPinningReportId(null);
    pendingFocusCardIdRef.current = null;

    setIsPlanning(false);
    setSubmitError(null);
    setFilter("all");
    clearAndCommitState();
    setStatusAnnouncement("All reports cleared.");
    setPlanAnnouncement("Response plan cleared.");
  }, [clearAllHighlights]);

  const grouped = useMemo(
    () => groupAndSortReports(state.reports, filter),
    [state.reports, filter]
  );

  const verifiedLocations = useMemo(
    () => getVerifiedLocations(state.reports),
    [state.reports]
  );

  const simStats = useMemo(
    () => computeSimulationDashboardStats(state.reports, simState.elapsedSimMinutes),
    [state.reports, simState.elapsedSimMinutes]
  );

  const simClockLabel = useMemo(
    () => formatSimulatedClock(simState.elapsedSimMinutes),
    [simState.elapsedSimMinutes]
  );

  const resolvedPlans = useMemo(() => {
    if (state.plans && state.plans.length > 0) {
      return state.plans;
    }
    const inputs = reportsToPlannerInputs(state.reports);
    return buildDeterministicBatchPlan(inputs);
  }, [state.plans, state.reports]);

  const plannerMode: PlannerMode =
    state.plans && state.plans.length > 0
      ? (state.plannerSummary?.planner_mode ??
          state.plans[0]?.planner_mode ??
          "fallback")
      : "fallback";
  const planFallbackReason =
    state.plans && state.plans.length > 0
      ? (state.plannerSummary?.fallback_reason ??
          state.plans[0]?.fallback_reason ??
          null)
      : null;

  const value: ReportsContextValue = {
    reports: state.reports,
    verifiedLocations,
    grouped,
    plans: resolvedPlans,
    plannerMode,
    planFallbackReason,
    planAnnouncement,
    isPlanning,
    filter,
    setFilter,
    lastRunSummary: state.lastRunSummary,
    statusAnnouncement,
    isLoaded,
    isSubmitting,
    retryingId,
    submitError,
    clearSubmitError,
    submitMessages,
    retryFailedReport,
    confirmReportById,
    editReportById,
    rejectReportById,
    restoreReportById,
    unmergeReportById,
    clearAllReports,
    simState,
    simStats,
    simClockLabel,
    simAnnouncement,
    simFallbackNotice,
    simIsProcessingLive,
    highlightedReportIds,
    playSimulationNow,
    pauseSimulationNow,
    resumeSimulationNow,
    resetSimulationNow,
    stepSimulationNow,
    changeSimulationSpeed,
    changeSimulationMode,
    clearSimulationOnly,
    activeConsoleTab,
    setActiveConsoleTab,
    pinningReportId,
    startPinOnMap,
    cancelPinOnMap,
    pinReportLocationById,
    removeReportPinById,
    focusReportCardById,
  };

  return (
    <ReportsContext.Provider value={value}>{children}</ReportsContext.Provider>
  );
}

export function useReports(): ReportsContextValue {
  const ctx = useContext(ReportsContext);
  if (!ctx) {
    throw new Error("useReports must be used inside a ReportsProvider");
  }
  return ctx;
}
