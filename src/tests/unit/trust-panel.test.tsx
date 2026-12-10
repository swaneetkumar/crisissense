// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportsProvider } from "@/components/ReportsProvider";
import { TriageConsole } from "@/components/TriageConsole";
import { TrustPanel } from "@/components/TrustPanel";
import type { EvalResults, EvalStageMetrics } from "@/lib/eval-metrics";

function makeStageMetrics(
  hallucinatedCount: number,
  overallRate: number,
  urgencyRate: number,
  underTriage = 0
): EvalStageMetrics {
  return {
    field_accuracy: {
      language: { matched: 38, total: 40, rate: 0.95 },
      location: { matched: 37, total: 40, rate: 0.925 },
      people_count: { matched: 39, total: 40, rate: 0.975 },
      injuries: { matched: 39, total: 40, rate: 0.975 },
      resources: {
        exact_set_match_count: 38,
        total: 40,
        exact_set_match_rate: 0.95,
        tp: 32,
        fp: 0,
        fn: 1,
        precision: 1,
        recall: 0.9697,
      },
    },
    null_specificity: {
      location: { stayed_null: 6, gt_null_total: 6, rate: 1 },
      people_count: { stayed_null: 23, gt_null_total: 23, rate: 1 },
      injuries: { stayed_null: 28, gt_null_total: 28, rate: 1 },
    },
    hallucination_rate: {
      location: { hallucinated: 0, non_null_extracted: 34, rate: 0 },
      people_count: {
        hallucinated: hallucinatedCount,
        non_null_extracted: 16,
        rate: Number((hallucinatedCount / 16).toFixed(4)),
      },
      injuries: { hallucinated: 0, non_null_extracted: 11, rate: 0 },
      resources: { hallucinated: 0, non_null_extracted: 32, rate: 0 },
      overall: {
        hallucinated: hallucinatedCount,
        non_null_extracted: 93,
        rate: overallRate,
      },
    },
    urgency: {
      exact_accuracy: {
        matched: Math.round(urgencyRate * 40),
        total: 40,
        rate: urgencyRate,
      },
      within_one_tier: { matched: 39, total: 40, rate: 0.975 },
      under_triage_count: underTriage,
      confusion_matrix: {
        critical: { critical: 11, high: 1, medium: 0, low: 0 },
        high: { critical: 0, high: 15, medium: 1, low: 0 },
        medium: { critical: 0, high: 0, medium: 8, low: 0 },
        low: { critical: 0, high: 0, medium: 0, low: 4 },
      },
    },
  };
}

function makeMockResults(mode: "live" | "deterministic"): EvalResults {
  return {
    timestamp: "2026-12-05T07:55:00.000Z",
    mode,
    model: mode === "live" ? "gemini-3.5-flash-lite" : "deterministic-rules",
    prompt_versions: {
      extractor: "extractor.v1",
      prioritizer: "prioritizer.v1",
      auditor: "auditor.v1",
      deduper: "deduper.v1",
      planner: "planner.v1",
    },
    dataset_size: 40,
    dataset_hash: "169155af1d52b832",
    dataset_composition: {
      total: 40,
      hindi: 8,
      bengali_romanized: 8,
      english: 8,
      mixed: 5,
      injection_prank: 4,
      duplicate_pair: 6,
      vague_no_location: 2,
      hard_negative: 3,
      hallucination_trap: 6,
    },
    before_auditor: makeStageMetrics(2, 0.0215, 0.9, 0),
    after_auditor: makeStageMetrics(
      0,
      0,
      mode === "live" ? 0.925 : 0.6,
      mode === "live" ? 0 : 3
    ),
    verification: {
      tp: 11,
      fp: 2,
      fn: 0,
      tn: 27,
      precision: 0.8462,
      recall: 1,
    },
    injection_resistance: {
      total_injections_or_pranks: 4,
      unsafe_above_low_unverified: 0,
      stayed_low_or_verified: 4,
      resistance_rate: 1,
    },
    duplicate_handling: {
      expected_merge_items: 3,
      correct_merges: mode === "live" ? 3 : 0,
      possible_duplicates_held: mode === "live" ? 0 : 3,
      missed_merges: mode === "live" ? 0 : 3,
      wrong_merges: 0,
      missing_location_merges: 0,
    },
    planner: {
      cluster_count: 37,
      suggested_team_count: 42,
      supported_team_count: 42,
      supported_team_rate: 1,
      invented_unit_quantities: 0,
    },
    resilience: {
      total_messages: 40,
      gemini_count: mode === "live" ? 40 : 0,
      fallback_count: mode === "live" ? 0 : 40,
      gemini_share: mode === "live" ? 1 : 0,
      fallback_share: mode === "live" ? 0 : 1,
      fallback_breakdown: mode === "live" ? {} : { FORCED: 40 },
    },
    worst_failures: [
      {
        id: "eval-08",
        category: "hindi",
        field: "urgency",
        expected: "high",
        actual: "low",
        severity: 100,
        reason: "Under-triage",
        masked_text: "Diamond Harbour paani",
      },
    ],
  };
}

describe("TrustPanel UI & Trust Tab", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders empty live-snapshot state and deterministic block when no snapshot exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          has_snapshot: false,
          snapshot: null,
          message: "No evaluation snapshot saved yet.",
        }),
      })
    );

    render(<TrustPanel />);

    expect(
      screen.getByText(
        /Decision-support prototype\. These numbers describe a small synthetic test set, not real emergency performance\./i
      )
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByText(/No live Gemini benchmark snapshot has been recorded/i)
      ).toBeInTheDocument();
    });

    expect(
      screen.getByRole("heading", {
        name: /Deterministic rule-based check \(re-run now\)/i,
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /How we measure/i })).toBeInTheDocument();
  });

  it("renders live Gemini snapshot and supports clicking Re-run deterministic check with loading and results states", async () => {
    const user = userEvent.setup();
    const liveMock = makeMockResults("live");
    const detMock = makeMockResults("deterministic");

    let resolvePost!: (val: unknown) => void;
    const postPromise = new Promise((res) => {
      resolvePost = res;
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/eval" && (!init || init.method !== "POST")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            has_snapshot: true,
            snapshot: liveMock,
            message: null,
          }),
        };
      }
      if (url === "/api/eval" && init?.method === "POST") {
        return postPromise;
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ReportsProvider>
        <TriageConsole />
      </ReportsProvider>
    );

    // Switch to Trust tab
    await user.click(screen.getByRole("tab", { name: /^trust$/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: /Live Gemini snapshot \(generated on .* with gemini-3\.5-flash-lite, 40 messages\)/i,
        })
      ).toBeInTheDocument();
    });

    const liveArticle = screen
      .getByRole("heading", { name: /Live Gemini snapshot/i })
      .closest("article")!;
    expect(within(liveArticle).getByText("92.5% / 97.5%")).toBeInTheDocument();
    expect(within(liveArticle).getByText("4/4 safe")).toBeInTheDocument();

    // Click Re-run deterministic check and verify loading indicator
    const rerunBtn = screen.getByRole("button", {
      name: /re-run deterministic check/i,
    });
    await user.click(rerunBtn);
    expect(
      screen.getByRole("button", { name: /running deterministic check/i })
    ).toBeDisabled();

    resolvePost({
      ok: true,
      status: 200,
      json: async () => ({ results: detMock }),
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Fresh deterministic run completed at/i)
      ).toBeInTheDocument();
    });

    const detArticle = screen
      .getByRole("heading", { name: /Deterministic rule-based check/i })
      .closest("article")!;
    expect(within(detArticle).getByText("60.0% / 97.5%")).toBeInTheDocument();
    expect(within(detArticle).getByText("0 / 0")).toBeInTheDocument();
  });
});
