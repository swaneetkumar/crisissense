import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  runDedupeAndClusterAuditForBatch,
  runTriagePipelineForMessage,
  type TriagePipelineResult,
} from "@/agents/pipeline";
import rawDataset from "@/data/labelled-dataset.json";
import {
  computeEvalMetrics,
  LabelledDatasetSchema,
  type EvalClusterPlanOutcome,
  type EvalItemOutcome,
  type EvalMode,
  type EvalResults,
  type LabelledDatasetItem,
} from "@/lib/eval-metrics";
import { getGeminiModelName } from "@/lib/gemini";
import { maskPII } from "@/lib/pii";
import { sanitizeCitizenMessage } from "@/lib/sanitize";
import { needsVerification } from "@/lib/verification";
import { version as auditorVersion } from "@/prompts/auditor.v1";
import { version as deduperVersion } from "@/prompts/deduper.v1";
import { version as extractorVersion } from "@/prompts/extractor.v1";
import { version as plannerVersion } from "@/prompts/planner.v1";
import { version as prioritizerVersion } from "@/prompts/prioritizer.v1";

export const DEFAULT_EVAL_DELAY_MS = 6000;

export function getEvalDelayMs(): number {
  const raw = process.env.EVAL_DELAY_MS?.trim();
  if (!raw) {
    return DEFAULT_EVAL_DELAY_MS;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_EVAL_DELAY_MS;
}

export function evalIdToUuid(itemId: string): string {
  const hex = crypto.createHash("sha256").update(itemId).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function loadLabelledDataset(): {
  items: LabelledDatasetItem[];
  datasetHash: string;
} {
  const items = LabelledDatasetSchema.parse(rawDataset);
  const datasetHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(items))
    .digest("hex")
    .slice(0, 16);
  return { items, datasetHash };
}

interface PreparedEntry {
  item: LabelledDatasetItem;
  messageId: string;
  maskedText: string;
  receivedAt: string;
  injectionSignals: string[];
  pipelineResult: TriagePipelineResult | null;
}

interface ProgressCheckpoint {
  datasetHash: string;
  completed: Record<
    string,
    {
      messageId: string;
      maskedText: string;
      receivedAt: string;
      injectionSignals: string[];
      pipelineResult: TriagePipelineResult;
    }
  >;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasRateLimitedStage(result: TriagePipelineResult): boolean {
  return (
    result.extraction.fallback_reason === "GEMINI_RATE_LIMITED" ||
    result.prioritization.fallback_reason === "GEMINI_RATE_LIMITED" ||
    result.audit.fallback_reason === "GEMINI_RATE_LIMITED"
  );
}

function readCheckpoint(
  progressFilePath: string,
  datasetHash: string
): ProgressCheckpoint {
  if (!fs.existsSync(progressFilePath)) {
    return { datasetHash, completed: {} };
  }
  try {
    const parsed = JSON.parse(
      fs.readFileSync(progressFilePath, "utf8")
    ) as ProgressCheckpoint;
    if (
      parsed &&
      parsed.datasetHash === datasetHash &&
      parsed.completed &&
      typeof parsed.completed === "object"
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupted checkpoint and start clean.
  }
  return { datasetHash, completed: {} };
}

function writeCheckpoint(
  progressFilePath: string,
  checkpoint: ProgressCheckpoint
): void {
  fs.mkdirSync(path.dirname(progressFilePath), { recursive: true });
  fs.writeFileSync(progressFilePath, JSON.stringify(checkpoint, null, 2), "utf8");
}

export interface RunEvaluationOptions {
  mode: EvalMode;
  delayMs?: number;
  progressFilePath?: string;
  onProgress?: (info: {
    index: number;
    total: number;
    id: string;
    resumed: boolean;
    retried: number;
    mode: string;
  }) => void;
}

/**
 * Executes the Phase 10 evaluation across all 40 labelled items.
 * - `deterministic`: zero Gemini calls, runs with `forceFallback: true` across all agents.
 * - `live`: processes sequentially with throttling, 429 retry-with-backoff, and checkpoint resume.
 */
export async function runEvaluationSuite(
  options: RunEvaluationOptions
): Promise<EvalResults> {
  const { items, datasetHash } = loadLabelledDataset();
  const isDeterministic = options.mode === "deterministic";
  const delayMs = isDeterministic ? 0 : (options.delayMs ?? getEvalDelayMs());
  const baseTimeMs = Date.UTC(2026, 11, 5, 0, 0, 0);

  const checkpoint =
    !isDeterministic && options.progressFilePath
      ? readCheckpoint(options.progressFilePath, datasetHash)
      : { datasetHash, completed: {} };

  const entries: PreparedEntry[] = [];
  const uuidToItemId = new Map<string, string>();
  const uuidToItem = new Map<string, LabelledDatasetItem>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const messageId = evalIdToUuid(item.id);
    uuidToItemId.set(messageId, item.id);
    uuidToItem.set(messageId, item);

    const existing = checkpoint.completed[item.id];
    if (!isDeterministic && existing) {
      entries.push({
        item,
        messageId: existing.messageId,
        maskedText: existing.maskedText,
        receivedAt: existing.receivedAt,
        injectionSignals: existing.injectionSignals,
        pipelineResult: existing.pipelineResult,
      });
      options.onProgress?.({
        index: i + 1,
        total: items.length,
        id: item.id,
        resumed: true,
        retried: 0,
        mode: existing.pipelineResult.extraction.extraction_mode,
      });
      continue;
    }

    const receivedAt = new Date(baseTimeMs + i * 1000).toISOString();
    const pii = maskPII(item.message);
    const sanitized = sanitizeCitizenMessage(pii.maskedText);
    const maskedText = sanitized.sanitizedText || "[Empty]";

    let result: TriagePipelineResult | null = null;
    let retryCount = 0;

    if (isDeterministic) {
      result = await runTriagePipelineForMessage(
        {
          messageId,
          maskedText,
          receivedAt,
          piiRedactedCount: pii.piiRedactedCount,
          injectionSignals: sanitized.injectionSignals,
        },
        { forceFallback: true, retryDelayMs: 0 }
      );
    } else {
      for (let attempt = 0; attempt < 3; attempt++) {
        result = await runTriagePipelineForMessage({
          messageId,
          maskedText,
          receivedAt,
          piiRedactedCount: pii.piiRedactedCount,
          injectionSignals: sanitized.injectionSignals,
        });
        if (!hasRateLimitedStage(result) || attempt === 2) {
          break;
        }
        retryCount += 1;
        const waitMs = Math.max(delayMs * (attempt + 2), 15_000);
        await sleep(waitMs);
      }

      if (result && options.progressFilePath) {
        checkpoint.completed[item.id] = {
          messageId,
          maskedText,
          receivedAt,
          injectionSignals: sanitized.injectionSignals,
          pipelineResult: result,
        };
        writeCheckpoint(options.progressFilePath, checkpoint);
      }
    }

    options.onProgress?.({
      index: i + 1,
      total: items.length,
      id: item.id,
      resumed: false,
      retried: retryCount,
      mode: result?.extraction.extraction_mode ?? "fallback",
    });

    entries.push({
      item,
      messageId,
      maskedText,
      receivedAt,
      injectionSignals: sanitized.injectionSignals,
      pipelineResult: result,
    });

    if (!isDeterministic && i < items.length - 1 && delayMs > 0) {
      await sleep(delayMs);
    }
  }

  const batchOutcome = await runDedupeAndClusterAuditForBatch(
    entries.map((e) => ({
      messageId: e.messageId,
      maskedText: e.maskedText,
      receivedAt: e.receivedAt,
      injectionSignals: e.injectionSignals,
      pipelineResult: e.pipelineResult,
    })),
    [],
    { forceFallback: isDeterministic, retryDelayMs: isDeterministic ? 0 : undefined }
  );

  // Track active clusters incrementally so merge target members and null-location checks match batch order.
  const clusterMembersByClusterUuid = new Map<string, string[]>();
  const clusterHasNullLocation = new Map<string, boolean>();

  const evalOutcomes: EvalItemOutcome[] = entries.map((entry, idx) => {
    const batchItem = batchOutcome.items[idx];
    if (!batchItem) {
      return {
        id: entry.item.id,
        maskedText: entry.maskedText,
        rawExtraction: null,
        cleanedExtraction: null,
        prioritization: null,
        audit: null,
        finalUrgency: null,
        dedupe: null,
        targetClusterMemberIds: [],
        hasMissingLocationInCluster: true,
        needsVerification: true,
        pipelineError: true,
      };
    }

    const dedupe = batchItem.dedupe;
    let targetClusterMemberIds: string[] = [];
    let hasMissingLocationInCluster = false;

    if (dedupe.decision === "merged" && dedupe.target_cluster_id) {
      const existingUuids =
        clusterMembersByClusterUuid.get(dedupe.target_cluster_id) ?? [
          dedupe.target_cluster_id,
        ];
      targetClusterMemberIds = existingUuids.map(
        (u) => uuidToItemId.get(u) ?? u
      );
      hasMissingLocationInCluster =
        batchItem.extraction.location === null ||
        Boolean(clusterHasNullLocation.get(dedupe.target_cluster_id));

      existingUuids.push(entry.messageId);
      clusterMembersByClusterUuid.set(dedupe.target_cluster_id, existingUuids);
      clusterHasNullLocation.set(
        dedupe.target_cluster_id,
        hasMissingLocationInCluster
      );
    } else {
      clusterMembersByClusterUuid.set(entry.messageId, [entry.messageId]);
      clusterHasNullLocation.set(
        entry.messageId,
        batchItem.extraction.location === null
      );
    }

    const verif = needsVerification({
      maskedText: entry.maskedText,
      extraction: batchItem.extraction,
      prioritization: batchItem.prioritization,
      audit: batchItem.audit,
      dedupe: batchItem.dedupe,
      source: batchItem.extraction.extraction_mode,
      injectionSignals: entry.injectionSignals,
    });

    return {
      id: entry.item.id,
      maskedText: entry.maskedText,
      rawExtraction: batchItem.rawExtraction,
      cleanedExtraction: batchItem.extraction,
      prioritization: batchItem.prioritization,
      audit: batchItem.audit,
      finalUrgency: batchItem.finalUrgency,
      dedupe: batchItem.dedupe,
      targetClusterMemberIds,
      hasMissingLocationInCluster,
      needsVerification: verif.needs,
      pipelineError: false,
    };
  });

  const inputByClusterId = new Map(
    batchOutcome.plannerInputs.map((inp) => [inp.clusterId, inp])
  );
  const clusterPlans: EvalClusterPlanOutcome[] = [];
  for (const plan of batchOutcome.plans) {
    const cluster = inputByClusterId.get(plan.clusterId);
    if (cluster) {
      clusterPlans.push({
        cluster,
        suggested_teams: plan.suggested_teams,
      });
    }
  }

  return computeEvalMetrics({
    items,
    outcomes: evalOutcomes,
    clusterPlans,
    mode: options.mode,
    model: isDeterministic ? "deterministic-rules" : getGeminiModelName(),
    promptVersions: {
      extractor: extractorVersion,
      prioritizer: prioritizerVersion,
      auditor: auditorVersion,
      deduper: deduperVersion,
      planner: plannerVersion,
    },
    datasetHash,
  });
}

export function runDeterministicEvaluation(): Promise<EvalResults> {
  return runEvaluationSuite({ mode: "deterministic" });
}
