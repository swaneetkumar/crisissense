// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import axe from "axe-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("leaflet/dist/leaflet.css", () => ({}));

vi.mock("leaflet", () => {
  const fakeL = {
    map: vi.fn(() => ({
      setView: vi.fn(),
      fitBounds: vi.fn(),
      on: vi.fn(),
      remove: vi.fn(),
    })),
    tileLayer: vi.fn(() => ({
      on: vi.fn(),
      addTo: vi.fn(),
    })),
    layerGroup: vi.fn(() => ({
      addTo: vi.fn(),
      clearLayers: vi.fn(),
    })),
    divIcon: vi.fn((options: Record<string, unknown>) => options),
    marker: vi.fn(() => {
      const m = {
        bindPopup: vi.fn(() => m),
        addTo: vi.fn(() => m),
      };
      return m;
    }),
    latLngBounds: vi.fn((coords: [number, number][]) => ({
      coords,
      isValid: () => coords.length > 0,
    })),
  };
  return { default: fakeL };
});

import { AppFooter } from "@/components/AppFooter";
import { CommandHeader } from "@/components/CommandHeader";
import { DisclaimerBanner } from "@/components/DisclaimerBanner";
import { ReportsProvider } from "@/components/ReportsProvider";
import { TriageConsole } from "@/components/TriageConsole";
import { TrustPanel } from "@/components/TrustPanel";
import { buildDeterministicBatchPlan } from "@/lib/capabilities";
import {
  reportsToPlannerInputs,
  saveStoredState,
  type StoredReport,
} from "@/lib/store";
import evalSnapshot from "../../../data/eval-results.json";
import type { Language, Resource, Urgency, VerificationStatus } from "@/schemas/common";

function makeAuditReport(opts: {
  id: string;
  maskedText: string;
  language: Language;
  location: string | null;
  urgency: Urgency;
  status: VerificationStatus;
  peopleCount?: number | null;
  merged?: boolean;
  possibleDupOf?: string | null;
}): StoredReport {
  const resources: Resource[] =
    opts.urgency === "critical" ? ["ambulance"] : ["boat"];
  const extraction = {
    messageId: opts.id,
    language: opts.language,
    location: opts.location,
    people_count: opts.peopleCount ?? null,
    injuries: opts.urgency === "critical" ? true : null,
    injury_detail: opts.urgency === "critical" ? "bleeding" : null,
    resources_needed: resources,
    urgency: opts.urgency,
    confidence: 0.9,
    reason: `Assessment for ${opts.location ?? "unknown area"}.`,
    evidence_quotes: opts.location
      ? [{ field: "location" as const, quote: opts.location }]
      : [],
    extraction_mode: "gemini" as const,
    fallback_reason: null,
  };

  return {
    id: opts.id,
    maskedText: opts.maskedText,
    receivedAt: "2026-12-10T01:00:00.000Z",
    ai_snapshot: extraction,
    extraction: {
      ...extraction,
      resources_needed: [...extraction.resources_needed],
    },
    prioritization: {
      messageId: opts.id,
      urgency: opts.urgency,
      priority_score:
        opts.urgency === "critical"
          ? 85
          : opts.urgency === "high"
            ? 65
            : opts.urgency === "medium"
              ? 35
              : 15,
      priority_factors: ["Explicit emergency cue"],
      priority_reason: `Prioritized as ${opts.urgency}.`,
      suspected_prank_or_injection: false,
      disagreement_flagged: false,
      prioritizer_mode: "gemini",
      fallback_reason: null,
    },
    audit: {
      messageId: opts.id,
      verdict: opts.status === "needs_verification" ? "needs_review" : "pass",
      hallucination_flags: [],
      quarantined_fields: [],
      quarantine_details: [],
      invariant_violations: [],
      needs_human_verification: opts.status === "needs_verification",
      verification_reasons:
        opts.status === "needs_verification"
          ? ["Low confidence / review required"]
          : [],
      audit_notes: "Grounded cleanly.",
      auditor_mode: "gemini_plus_rules",
      fallback_reason: null,
    },
    final_urgency: opts.urgency,
    operator_overrides: null,
    verification_status: opts.status,
    previous_verification_status: null,
    verification_reasons:
      opts.status === "needs_verification"
        ? ["Verification required before action"]
        : [],
    event_log: [
      {
        at: "2026-12-10T01:00:00.000Z",
        action: "Triaged",
        detail: "Processed by test fixture",
      },
    ],
    source: "gemini",
    fallback_reason: null,
    error: null,
    errorCode: null,
    promptVersion: "extractor.v1",
    model: "gemini-3.5-flash-lite",
    piiRedactedCount: 0,
    injectionSignals: [],
    cluster_id: opts.id,
    member_report_ids: opts.merged ? [opts.id, `${opts.id}-m2`] : [opts.id],
    members: opts.merged
      ? [
          {
            id: opts.id,
            maskedText: opts.maskedText,
            receivedAt: "2026-12-10T01:00:00.000Z",
            ai_snapshot: extraction,
            extraction: {
              ...extraction,
              resources_needed: [...extraction.resources_needed],
            },
            prioritization: null,
            audit: null,
            final_urgency: opts.urgency,
            operator_overrides: null,
            verification_status: opts.status,
            previous_verification_status: null,
            verification_reasons: [],
            event_log: [],
            source: "gemini",
            fallback_reason: null,
            promptVersion: "extractor.v1",
            model: "gemini-3.5-flash-lite",
            piiRedactedCount: 0,
            injectionSignals: [],
          },
          {
            id: `${opts.id}-m2`,
            maskedText: "Amader barir shamne Garia te jol dhukche",
            receivedAt: "2026-12-10T01:05:00.000Z",
            ai_snapshot: {
              ...extraction,
              language: "bengali_romanized",
              resources_needed: ["boat"],
            },
            extraction: {
              ...extraction,
              language: "bengali_romanized",
              resources_needed: ["boat"],
            },
            prioritization: null,
            audit: null,
            final_urgency: opts.urgency,
            operator_overrides: null,
            verification_status: opts.status,
            previous_verification_status: null,
            verification_reasons: [],
            event_log: [],
            source: "gemini",
            fallback_reason: null,
            promptVersion: "extractor.v1",
            model: "gemini-3.5-flash-lite",
            piiRedactedCount: 0,
            injectionSignals: [],
          },
        ]
      : [],
    merged: Boolean(opts.merged),
    dedupe: null,
    dedupe_decision: opts.possibleDupOf
      ? "possible_duplicate"
      : opts.merged
        ? "merged"
        : "new_cluster",
    possible_duplicate_of: opts.possibleDupOf ?? null,
    possible_duplicate_reason: opts.possibleDupOf
      ? "Potential match in same ward"
      : null,
    people_count_note: opts.merged ? "corroborated across 2 reports" : null,
    cluster_audit_notes: [],
  };
}

function seedFixtureReports() {
  const reports: StoredReport[] = [
    makeAuditReport({
      id: "550e8400-e29b-41d4-a716-446655443001",
      maskedText: "मेरे घर में पानी भर गया है, 3 लोग फंसे हैं Behala chowrasta",
      language: "hindi",
      location: "Behala chowrasta",
      urgency: "critical",
      status: "confirmed",
      peopleCount: 3,
      merged: true,
    }),
    makeAuditReport({
      id: "550e8400-e29b-41d4-a716-446655443002",
      maskedText: "Unlisted Para te barite jol dhukche, buro dadu atke",
      language: "bengali_romanized",
      location: "Unlisted Para",
      urgency: "high",
      status: "confirmed",
    }),
    makeAuditReport({
      id: "550e8400-e29b-41d4-a716-446655443003",
      maskedText: "Need food and shelter near Salt Lake Sector 5",
      language: "english",
      location: "Salt Lake Sector 5",
      urgency: "medium",
      status: "needs_verification",
      possibleDupOf: "550e8400-e29b-41d4-a716-446655443001",
    }),
  ];
  const plans = buildDeterministicBatchPlan(reportsToPlannerInputs(reports));
  saveStoredState({
    version: 4,
    reports,
    lastRunSummary: {
      gemini: 3,
      fallback: 0,
      failed: 0,
      fallback_used: false,
      model: "gemini-3.5-flash-lite",
      promptVersion: "extractor.v1",
      ranAt: "2026-12-10T01:00:00.000Z",
    },
    plans,
    plannerSummary: {
      planner_mode: "fallback",
      cluster_count: plans.length,
      fallback_reason: null,
    },
  });
}

function renderFullShell(children: React.ReactNode) {
  return render(
    <>
      <a href="#main-content" className="sr-only">
        Skip to main content
      </a>
      <DisclaimerBanner />
      <ReportsProvider>
        <CommandHeader />
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
        <AppFooter />
      </ReportsProvider>
    </>
  );
}

async function runAxeAudit(root: HTMLElement) {
  const results = await axe.run(root, {
    rules: {
      // Canvas color-contrast calculation is unreliable inside headless JSDOM;
      // contrast ratios are independently verified in our palette audit.
      "color-contrast": { enabled: false },
    },
  });

  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  return {
    allViolations: results.violations,
    blocking,
  };
}

describe("Phase 12 Automated Accessibility Audit (axe-core)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("audits Triage Console (queue cards, language attributes, Simulate Night timeline, Suggested response plan) and Edit modal with 0 critical/serious axe violations", async () => {
    seedFixtureReports();
    const { container } = renderFullShell(<TriageConsole />);

    // Verify BCP-47 lang attributes on citizen message text blocks
    expect(
      screen.getByText(/मेरे घर में पानी भर गया है/i)
    ).toHaveAttribute("lang", "hi");
    expect(
      screen.getByText(/Unlisted Para te barite jol dhukche/i)
    ).toHaveAttribute("lang", "bn");
    expect(
      screen.getByText(/Need food and shelter near Salt Lake Sector 5/i)
    ).toHaveAttribute("lang", "en");

    // Verify skip-to-content link, landmark headings & single h1
    const skipLink = screen.getByRole("link", { name: /Skip to main content/i });
    expect(skipLink).toHaveAttribute("href", "#main-content");
    const mainLandmark = screen.getByRole("main");
    expect(mainLandmark).toHaveAttribute("id", "main-content");
    expect(mainLandmark).toHaveAttribute("tabindex", "-1");
    mainLandmark.focus();
    expect(document.activeElement).toBe(mainLandmark);

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      /Decision-support prototype, not a real emergency service\./i
    );

    // Expand Simulate Night timeline table for full table audit
    const simSection = screen.getByRole("region", { name: /Simulate Night/i });
    fireEvent.click(
      within(simSection).getByRole("button", { name: /Show data table/i })
    );

    const consoleAudit = await runAxeAudit(container);
    expect(consoleAudit.blocking).toEqual([]);
    expect(consoleAudit.allViolations).toEqual([]);

    // Open Edit Dialog and audit dialog accessibility
    const editButtons = screen.getAllByRole("button", { name: /^Edit$/i });
    fireEvent.click(editButtons[0]!);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();

    const dialogAudit = await runAxeAudit(container);
    expect(dialogAudit.blocking).toEqual([]);
    expect(dialogAudit.allViolations).toEqual([]);
  });

  it("audits the Trust tab with loaded snapshot metrics, wide scrollable tables, and confusion matrix with 0 axe violations", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          has_snapshot: true,
          snapshot: evalSnapshot,
          message: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const { container } = renderFullShell(<TrustPanel />);

    await screen.findByText(/Urgency 4×4 confusion matrix/i);

    // Every wide metrics/confusion table must sit inside an overflow-x-auto scroller for 360px viewports
    const tables = screen.getAllByRole("table");
    expect(tables.length).toBeGreaterThanOrEqual(2);
    for (const table of tables) {
      expect(table.parentElement).toHaveClass("overflow-x-auto");
    }

    const audit = await runAxeAudit(container);
    expect(audit.blocking).toEqual([]);
    expect(audit.allViolations).toEqual([]);
  });

  it("audits the Map tab (mocked Leaflet, plotted markers + unmapped list + accessible legend) with 0 axe violations", async () => {
    seedFixtureReports();
    const { container } = renderFullShell(<TriageConsole />);

    fireEvent.click(screen.getByRole("tab", { name: /^Map/i }));
    await screen.findByRole("heading", { name: /Verified Incidents Map/i });

    // Confirm both plotted and unmapped lists rendered for audit
    expect(screen.getByText("Unlisted Para")).toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
    });

    const audit = await runAxeAudit(container);
    expect(audit.blocking).toEqual([]);
    expect(audit.allViolations).toEqual([]);
  });
});
