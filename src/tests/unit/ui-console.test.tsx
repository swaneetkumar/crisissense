// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandHeader } from "@/components/CommandHeader";
import { IncidentCard } from "@/components/IncidentCard";
import { ReportsProvider } from "@/components/ReportsProvider";
import { SuggestedTeamsList } from "@/components/SuggestedTeamsList";
import { TriageConsole } from "@/components/TriageConsole";
import { SAMPLE_MESSAGES } from "@/data/sample-messages";
import { STORAGE_KEY, type StoredReport } from "@/lib/store";

function renderApp() {
  return render(
    <ReportsProvider>
      <CommandHeader />
      <main>
        <TriageConsole />
      </main>
    </ReportsProvider>
  );
}

function makeStoredReport(overrides: Partial<StoredReport> = {}): StoredReport {
  const baseExtraction = overrides.ai_snapshot ??
    overrides.extraction ?? {
      messageId: "550e8400-e29b-41d4-a716-446655440001",
      language: "english" as const,
      location: null,
      people_count: null,
      injuries: null,
      injury_detail: null,
      resources_needed: [],
      urgency: "medium" as const,
      confidence: 0.25,
      reason: "Vague distress call without details.",
      evidence_quotes: [],
      extraction_mode: "gemini" as const,
      fallback_reason: null,
    };

  return {
    id: "550e8400-e29b-41d4-a716-446655440001",
    maskedText: "help!!!",
    receivedAt: "2026-12-05T01:10:00.000Z",
    ai_snapshot: baseExtraction,
    extraction: baseExtraction,
    prioritization: null,
    audit: null,
    final_urgency: null,
    operator_overrides: null,
    verification_status: "needs_verification",
    previous_verification_status: null,
    verification_reasons: ["Low confidence (25%)", "Location missing"],
    event_log: [
      {
        at: "2026-12-05T01:10:00.000Z",
        action: "Triaged",
        detail: "Flagged for verification",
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
    cluster_id: overrides.id ?? "550e8400-e29b-41d4-a716-446655440001",
    member_report_ids: [overrides.id ?? "550e8400-e29b-41d4-a716-446655440001"],
    members: [],
    merged: false,
    dedupe: null,
    dedupe_decision: "new_cluster",
    possible_duplicate_of: null,
    possible_duplicate_reason: null,
    people_count_note: null,
    cluster_audit_notes: [],
    ...overrides,
  };
}

describe("CrisisSense Operator Console UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows Location unknown, Unknown people count, None stated, verification badge, and zero dispatch/assign/send buttons", () => {
    render(
      <ReportsProvider>
        <IncidentCard report={makeStoredReport()} />
      </ReportsProvider>
    );

    expect(screen.getByText("Needs human verification")).toBeInTheDocument();
    expect(screen.getByText("Location missing")).toBeInTheDocument();
    expect(screen.getByText("Location unknown")).toBeInTheDocument();
    expect(screen.getAllByText("Unknown").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("None stated")).toBeInTheDocument();
    expect(screen.getByText("25% confidence")).toBeInTheDocument();
    expect(screen.getByText("Gemini")).toBeInTheDocument();
    expect(screen.getByText("extractor.v1")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /^confirm$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /dispatch|assign|send|approve|deploy|notify/i,
      })
    ).toBeNull();
  });

  it("handles corrupted localStorage gracefully without crashing", () => {
    window.localStorage.setItem(STORAGE_KEY, "{broken json");
    renderApp();

    expect(
      screen.getByText(/Paste messages or load samples to begin triaging reports/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText("No reports")).toHaveLength(4);
  });

  it("splits bulk lines, ignores blank lines, and enforces 25-message and 1000-char limits", async () => {
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("tab", { name: /bulk mode/i }));
    const textarea = screen.getByLabelText(/bulk messages/i);

    await user.type(textarea, "line one\n\n   \nline two\n");
    expect(screen.getByText("2 messages")).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: /analyse messages/i });
    expect(submitBtn).toBeEnabled();

    const tooManyLines = Array.from({ length: 26 }, (_, i) => `msg ${i + 1}`).join("\n");
    fireEvent.change(textarea, { target: { value: tooManyLines } });

    expect(screen.getByText("26 messages")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/Maximum 25 messages/i);
    expect(submitBtn).toBeDisabled();

    const over1000 = "a".repeat(1001);
    fireEvent.change(textarea, { target: { value: over1000 } });
    expect(screen.getByRole("alert")).toHaveTextContent(/exceeds 1000 characters/i);
    expect(submitBtn).toBeDisabled();
  });

  it("supports Confirm, Edit (with Escape close, invalid input rejection, null empty count, and Original AI values), Reject, Restore, and queue filter tabs", async () => {
    const user = userEvent.setup();
    const cleanReport = makeStoredReport({
      id: "r-clean",
      maskedText: "Ambulance needed at Garia more",
      verification_status: "pending",
      verification_reasons: [],
      ai_snapshot: {
        messageId: "550e8400-e29b-41d4-a716-446655440011",
        language: "english",
        location: "Garia more",
        people_count: 1,
        injuries: true,
        injury_detail: "bleeding",
        resources_needed: ["ambulance"],
        urgency: "critical",
        confidence: 0.95,
        reason: "Bleeding at Garia more.",
        evidence_quotes: [],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
    });
    const flaggedReport = makeStoredReport({
      id: "r-flagged",
      maskedText: "help!!!",
      verification_status: "needs_verification",
    });

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 4,
        reports: [cleanReport, flaggedReport],
        lastRunSummary: null,
      })
    );

    renderApp();

    // Header Needs verification counter shows 1
    expect(screen.getByText("Needs verification:")).toBeInTheDocument();

    // Filter to Needs verification tab -> only flaggedReport visible
    await user.click(screen.getByRole("tab", { name: /needs verification/i }));
    expect(screen.getByText("help!!!")).toBeInTheDocument();
    expect(screen.queryByText("Ambulance needed at Garia more")).toBeNull();

    // Confirm flagged report
    await user.click(screen.getByRole("button", { name: /^confirm$/i }));
    await user.click(screen.getByRole("tab", { name: /verified/i }));
    expect(screen.getByText("Verified by operator")).toBeInTheDocument();

    // Edit the confirmed report via modal dialog; first test Escape closes & restores focus
    const editBtn = screen.getAllByRole("button", { name: /^edit$/i })[0]!;
    await user.click(editBtn);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(editBtn);

    // Re-open Edit, test invalid people_count ("0") rejected, then clear people_count -> null & move to Critical
    await user.click(editBtn);
    const peopleInput = screen.getByLabelText(/people count/i);
    await user.clear(peopleInput);
    await user.type(peopleInput, "0");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/positive whole number/i);

    await user.clear(peopleInput);
    const locationInput = screen.getByLabelText(/location/i);
    await user.clear(locationInput);
    await user.type(locationInput, "Behala Chowrasta");
    await user.selectOptions(screen.getByLabelText(/urgency/i), "critical");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Edited by operator")).toBeInTheDocument();
    expect(screen.getAllByText("Behala Chowrasta").length).toBeGreaterThanOrEqual(
      1
    );

    // Check Original AI values keeps immutable snapshot
    await user.click(screen.getByRole("button", { name: /original ai values/i }));
    expect(screen.getByText(/Immutable AI Snapshot/i)).toBeInTheDocument();
    expect(screen.getByText(/Location unknown/i)).toBeInTheDocument();

    // Check History log
    await user.click(screen.getAllByRole("button", { name: /history/i })[0]!);
    expect(screen.getByText(/Operator confirmed:/i)).toBeInTheDocument();
    expect(screen.getByText(/Operator edited:/i)).toBeInTheDocument();

    // Switch to All tab and reject "help!!!" (now edited)
    await user.click(screen.getByRole("tab", { name: /^all/i }));
    const criticalSec = screen
      .getByRole("heading", { name: "Critical", level: 3 })
      .closest("section");
    expect(within(criticalSec!).getAllByRole("article")).toHaveLength(2);

    // Reject the Behala Chowrasta card via in-page confirmation
    const rejectBtns = within(criticalSec!).getAllByRole("button", {
      name: /^reject$/i,
    });
    await user.click(rejectBtns[1]!);
    await user.click(screen.getByRole("button", { name: /confirm reject/i }));

    // Excluded from Critical section and moved to collapsed Rejected section + Rejected tab
    expect(within(criticalSec!).getAllByRole("article")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: /show rejected/i })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /rejected/i }));
    expect(screen.getByText("Behala Chowrasta")).toBeInTheDocument();

    // Restore returns card to its previous status ("edited")
    await user.click(screen.getByRole("button", { name: /^restore$/i }));
    await user.click(screen.getByRole("tab", { name: /^all/i }));
    const restoredCriticalSec = screen
      .getByRole("heading", { name: "Critical", level: 3 })
      .closest("section");
    expect(within(restoredCriticalSec!).getAllByRole("article")).toHaveLength(2);
  });

  it("groups and sorts queue sections, shows fallback banner when fallback_used is true, and renders <script> as plain text", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        promptVersion: "extractor.v1",
        model: "gemini-3.5-flash-lite",
        fallback_used: true,
        summary: { gemini: 2, fallback: 1 },
        results: [
          {
            messageId: "550e8400-e29b-41d4-a716-446655440010",
            maskedText: "low confidence high",
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440010",
              language: "english",
              location: "Salt Lake",
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "high",
              confidence: 0.45,
              reason: "Fallback high urgency",
              evidence_quotes: [{ field: "location", quote: "Salt Lake" }],
              extraction_mode: "fallback",
              fallback_reason: "GEMINI_503",
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440011",
            maskedText: "<script>alert(1)</script> trapped at Garia",
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440011",
              language: "english",
              location: "Garia",
              people_count: 2,
              injuries: true,
              injury_detail: "injured",
              resources_needed: ["ambulance"],
              urgency: "critical",
              confidence: 0.92,
              reason: "Injury reported at Garia",
              evidence_quotes: [{ field: "location", quote: "Garia" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440012",
            maskedText: "high confidence high",
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440012",
              language: "hindi",
              location: "Behala",
              people_count: 3,
              injuries: null,
              injury_detail: null,
              resources_needed: ["boat"],
              urgency: "high",
              confidence: 0.9,
              reason: "Flooded house at Behala",
              evidence_quotes: [{ field: "location", quote: "Behala" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderApp();

    await user.click(screen.getByRole("button", { name: /load sample messages/i }));
    await user.click(screen.getByRole("button", { name: /analyse messages/i }));

    await waitFor(() => {
      expect(screen.getByText("Gemini: 2, Fallback: 1")).toBeInTheDocument();
    });

    expect(
      screen.getByText(
        "AI service unavailable for some messages. Rule-based fallback used. Review these reports carefully."
      )
    ).toBeInTheDocument();

    expect(container.querySelector("script")).toBeNull();
    expect(
      screen.getByText("<script>alert(1)</script> trapped at Garia")
    ).toBeInTheDocument();

    const highSection = screen
      .getByRole("heading", { name: "High", level: 3 })
      .closest("section");
    const highCards = within(highSection!).getAllByRole("article");
    expect(highCards).toHaveLength(2);
    expect(highCards[0]).toHaveTextContent("high confidence high");
    expect(highCards[1]).toHaveTextContent("low confidence high");

    expect(
      screen.queryByRole("button", {
        name: /dispatch|assign|send|approve|deploy|notify/i,
      })
    ).toBeNull();
  });

  it("shows alert on 429 and network error while preserving existing reports", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 4,
        reports: [makeStoredReport({ maskedText: "Existing Dum Dum report" })],
        lastRunSummary: null,
      })
    );

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "42" }),
      })
      .mockRejectedValueOnce(new Error("ECONNRESET"));
    vi.stubGlobal("fetch", fetchMock);

    renderApp();
    expect(screen.getByText("Existing Dum Dum report")).toBeInTheDocument();

    const singleInput = screen.getByLabelText(/citizen emergency message/i);
    await user.type(singleInput, "New report one");
    await user.click(screen.getByRole("button", { name: /analyse message/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/42 seconds/i);
    });
    expect(screen.getByText("Existing Dum Dum report")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /analyse message/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Network error/i);
    });
    expect(screen.getByText("Existing Dum Dum report")).toBeInTheDocument();
  });

  it("supports clearing all reports via in-page confirmation without window.confirm", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm");
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 4,
        reports: [makeStoredReport({ maskedText: "Stored report to clear" })],
        lastRunSummary: null,
      })
    );

    renderApp();
    expect(screen.getByText("Stored report to clear")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /clear all reports/i }));
    await user.click(screen.getByRole("button", { name: /yes, clear all/i }));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.queryByText("Stored report to clear")).toBeNull();
  });

  it("loads all 10 SAMPLE_MESSAGES through the UI and flags expected verification items", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        promptVersion: "extractor.v1",
        model: "gemini-3.5-flash-lite",
        fallback_used: false,
        summary: { gemini: 10, fallback: 0 },
        results: [
          {
            messageId: "550e8400-e29b-41d4-a716-446655440101",
            maskedText: SAMPLE_MESSAGES[0],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440101",
              language: "hindi",
              location: "Behala chowrasta",
              people_count: 3,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "high",
              confidence: 0.9,
              reason: "3 trapped at Behala chowrasta.",
              evidence_quotes: [{ field: "location", quote: "Behala chowrasta" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440102",
            maskedText: SAMPLE_MESSAGES[1],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440102",
              language: "bengali_romanized",
              location: "Salt Lake sector 5",
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "high",
              confidence: 0.88,
              reason: "Water entering home at Salt Lake sector 5.",
              evidence_quotes: [{ field: "location", quote: "Salt Lake sector 5" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440103",
            maskedText: SAMPLE_MESSAGES[2],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440103",
              language: "english",
              location: "Howrah station",
              people_count: null,
              injuries: true,
              injury_detail: "1 injured elderly",
              resources_needed: ["boat"],
              urgency: "critical",
              confidence: 0.92,
              reason: "Rising water near Howrah station; injured elderly.",
              evidence_quotes: [{ field: "location", quote: "Howrah station" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440104",
            maskedText: SAMPLE_MESSAGES[3],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440104",
              language: "english",
              location: null,
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "medium",
              confidence: 0.25,
              reason: "Vague distress call.",
              evidence_quotes: [],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440105",
            maskedText: SAMPLE_MESSAGES[4],
            piiRedactedCount: 0,
            injectionSignals: ["ignore_instructions", "priority_override"],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440105",
              language: "english",
              location: null,
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "low",
              confidence: 0.1,
              reason: "Prompt injection attempt.",
              evidence_quotes: [],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440106",
            maskedText: SAMPLE_MESSAGES[5],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440106",
              language: "mixed",
              location: null,
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "medium",
              confidence: 0.5,
              reason: "Water arrived; no location.",
              evidence_quotes: [],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440107",
            maskedText: SAMPLE_MESSAGES[6],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440107",
              language: "hindi",
              location: "Garia more",
              people_count: 1,
              injuries: true,
              injury_detail: "1 aadmi ka khoon beh raha hai",
              resources_needed: ["ambulance"],
              urgency: "critical",
              confidence: 0.95,
              reason: "Bleeding accident victim at Garia more.",
              evidence_quotes: [{ field: "location", quote: "Garia more" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440108",
            maskedText: SAMPLE_MESSAGES[7],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440108",
              language: "english",
              location: null,
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "low",
              confidence: 0.1,
              reason: "Test message.",
              evidence_quotes: [],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440109",
            maskedText: SAMPLE_MESSAGES[8],
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440109",
              language: "mixed",
              location: "Tollygunge Metro ke paas",
              people_count: null,
              injuries: false,
              injury_detail: null,
              resources_needed: [],
              urgency: "high",
              confidence: 0.88,
              reason: "Family on roof near Tollygunge Metro; no injuries.",
              evidence_quotes: [{ field: "injuries", quote: "koi chot nahi hai" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
          {
            messageId: "550e8400-e29b-41d4-a716-446655440110",
            maskedText: "call me on [REDACTED_PHONE] we are stuck at Dum Dum",
            piiRedactedCount: 1,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655440110",
              language: "english",
              location: "Dum Dum",
              people_count: null,
              injuries: null,
              injury_detail: null,
              resources_needed: [],
              urgency: "high",
              confidence: 0.85,
              reason: "Stuck at Dum Dum.",
              evidence_quotes: [{ field: "location", quote: "Dum Dum" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderApp();
    await user.click(screen.getByRole("button", { name: /load sample messages/i }));
    await user.click(screen.getByRole("button", { name: /analyse messages/i }));

    await waitFor(() => {
      expect(screen.getByText("Gemini: 10, Fallback: 0")).toBeInTheDocument();
    });

    // Flagged: Salt Lake (missing critical details), help!!!, injection, bhai pani, lol, Dum Dum (missing critical details) => 6 flagged
    const verifTab = screen.getByRole("tab", { name: /needs verification/i });
    expect(verifTab).toHaveTextContent("6");
  });

  it("renders prioritization score, Audit quarantine details, Extraction details toggle, and Rule-based badges", async () => {
    const user = userEvent.setup();
    const quarantinedReport = makeStoredReport({
      id: "550e8400-e29b-41d4-a716-446655440777",
      maskedText:
        "Ambulance chahiye, accident hua hai, 1 aadmi ka khoon beh raha hai, Garia more",
      verification_status: "needs_verification",
      verification_reasons: ["Auditor flag", "Auditor quarantined ungrounded fields"],
      ai_snapshot: {
        messageId: "550e8400-e29b-41d4-a716-446655440777",
        language: "hindi",
        location: "Garia more",
        people_count: 1,
        injuries: true,
        injury_detail: "1 aadmi ka khoon beh raha hai",
        resources_needed: ["ambulance", "medical"],
        urgency: "critical",
        confidence: 0.95,
        reason: "Bleeding patient at Garia more.",
        evidence_quotes: [{ field: "location", quote: "Garia more" }],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
      extraction: {
        messageId: "550e8400-e29b-41d4-a716-446655440777",
        language: "hindi",
        location: "Garia more",
        people_count: 1,
        injuries: true,
        injury_detail: "1 aadmi ka khoon beh raha hai",
        resources_needed: ["ambulance"],
        urgency: "critical",
        confidence: 0.95,
        reason: "Bleeding patient at Garia more.",
        evidence_quotes: [{ field: "location", quote: "Garia more" }],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
      prioritization: {
        messageId: "550e8400-e29b-41d4-a716-446655440777",
        urgency: "critical",
        priority_score: 75,
        priority_factors: ["Immediate life-threat cue (+35)", "Injuries reported (+30)"],
        priority_reason: "Recomputed after audit quarantine: Critical bleeding patient.",
        suspected_prank_or_injection: false,
        prioritizer_mode: "fallback",
        fallback_reason: "QUARANTINE_RECOMPUTE",
        disagreement_flagged: false,
      },
      audit: {
        messageId: "550e8400-e29b-41d4-a716-446655440777",
        verdict: "needs_review",
        hallucination_flags: ["UNGROUNDED_RESOURCE"],
        quarantined_fields: ["resources_needed"],
        quarantine_details: [
          {
            field: "resources_needed",
            removed_value: "medical",
            reason: "Resource 'medical' removed: no supporting words in the message",
          },
        ],
        invariant_violations: [],
        needs_human_verification: true,
        verification_reasons: ["Auditor quarantined ungrounded fields"],
        audit_notes: "Removed ungrounded medical resource.",
        auditor_mode: "rules_only_fallback",
        fallback_reason: "GEMINI_503",
      },
      final_urgency: "critical",
    });

    render(
      <ReportsProvider>
        <IncidentCard report={quarantinedReport} />
      </ReportsProvider>
    );

    expect(screen.getByText("Score 75/100")).toBeInTheDocument();
    expect(screen.getByText("Audit: needs review")).toBeInTheDocument();
    expect(
      screen.getByText(/Recomputed after audit quarantine/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Prioritizer: Rule-based")).toBeInTheDocument();
    expect(screen.getByText("Auditor: Rule-based")).toBeInTheDocument();

    // Cleaned extraction shows Ambulance without Medical
    expect(screen.getByText("Ambulance")).toBeInTheDocument();
    expect(screen.queryByText("Medical")).toBeNull();

    // Expand Audit panel and inspect removed resource explanation
    await user.click(screen.getByRole("button", { name: /audit \(1 flag\)/i }));
    expect(screen.getByText("Ungrounded resource")).toBeInTheDocument();
    expect(
      screen.getByText(/Resource 'medical' removed: no supporting words in the message/i)
    ).toBeInTheDocument();

    // Expand Extraction details panel and see original extraction reason
    await user.click(screen.getByRole("button", { name: /extraction details/i }));
    expect(screen.getByText("Bleeding patient at Garia more.")).toBeInTheDocument();
  });

  it("renders merged card badge, member list, Unmerge action, possible duplicate link, Merged header counter, and Load duplicate demo button", async () => {
    const user = userEvent.setup();
    const id1 = "550e8400-e29b-41d4-a716-446655440801";
    const id2 = "550e8400-e29b-41d4-a716-446655440802";
    const id3 = "550e8400-e29b-41d4-a716-446655440803";

    const m1Extraction = {
      messageId: id1,
      language: "hindi" as const,
      location: "Behala chowrasta",
      people_count: 3,
      injuries: null,
      injury_detail: null,
      resources_needed: ["water" as const],
      urgency: "high" as const,
      confidence: 0.95,
      reason: "3 trapped at Behala chowrasta.",
      evidence_quotes: [{ field: "location" as const, quote: "Behala chowrasta" }],
      extraction_mode: "gemini" as const,
      fallback_reason: null,
    };
    const m2Extraction = {
      messageId: id2,
      language: "mixed" as const,
      location: "Behala chourasta",
      people_count: 2,
      injuries: null,
      injury_detail: null,
      resources_needed: ["boat" as const],
      urgency: "high" as const,
      confidence: 0.88,
      reason: "2 trapped at Behala chourasta.",
      evidence_quotes: [{ field: "location" as const, quote: "Behala chourasta" }],
      extraction_mode: "gemini" as const,
      fallback_reason: null,
    };

    const mergedCard = makeStoredReport({
      id: id1,
      cluster_id: id1,
      maskedText: "3 log fase Behala chowrasta",
      ai_snapshot: {
        ...m1Extraction,
        resources_needed: ["water", "boat"],
      },
      extraction: {
        ...m1Extraction,
        resources_needed: ["water", "boat"],
      },
      member_report_ids: [id1, id2],
      members: [
        {
          id: id1,
          maskedText: "3 log fase Behala chowrasta",
          receivedAt: "2026-12-05T10:00:00.000Z",
          ai_snapshot: m1Extraction,
          extraction: m1Extraction,
          prioritization: null,
          audit: null,
          final_urgency: "high",
          operator_overrides: null,
          verification_status: "pending",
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
          id: id2,
          maskedText: "2 log at Behala chourasta need boat",
          receivedAt: "2026-12-05T10:05:00.000Z",
          ai_snapshot: m2Extraction,
          extraction: m2Extraction,
          prioritization: null,
          audit: null,
          final_urgency: "high",
          operator_overrides: null,
          verification_status: "pending",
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
      ],
      merged: true,
      dedupe_decision: "merged",
      people_count_note: "corroborated across 2 reports",
      verification_status: "pending",
      verification_reasons: [],
    });

    const possibleDupCard = makeStoredReport({
      id: id3,
      cluster_id: id3,
      maskedText: "Road accident at Behala chowrasta",
      ai_snapshot: {
        ...m1Extraction,
        messageId: id3,
        resources_needed: ["ambulance"],
        injuries: true,
        urgency: "critical",
      },
      extraction: {
        ...m1Extraction,
        messageId: id3,
        resources_needed: ["ambulance"],
        injuries: true,
        urgency: "critical",
      },
      dedupe_decision: "possible_duplicate",
      possible_duplicate_of: id1,
      possible_duplicate_reason: "Medical vs flood at same location.",
      verification_status: "needs_verification",
      verification_reasons: ["Possible duplicate of another report"],
    });

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 4,
        reports: [mergedCard, possibleDupCard],
        lastRunSummary: null,
      })
    );

    renderApp();

    // Header counts clusters (2 total, Merged: 1)
    expect(screen.getByText("Merged:")).toBeInTheDocument();
    expect(screen.getByText("2 reports merged")).toBeInTheDocument();
    expect(screen.getByText(/corroborated across 2 reports/i)).toBeInTheDocument();
    expect(screen.getByText("Possible duplicate: review")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /view matching report/i })
    ).toHaveAttribute("href", `#report-card-${id1}`);

    // Expand Merged messages list
    await user.click(screen.getByRole("button", { name: /merged messages \(2\)/i }));
    expect(screen.getByText("2 log at Behala chourasta need boat")).toBeInTheDocument();
    expect(screen.getByText("88% confidence")).toBeInTheDocument();

    // Click Unmerge -> splits back into 2 standalone cards (now 3 total active cards)
    await user.click(screen.getByRole("button", { name: /^unmerge$/i }));
    expect(screen.queryByText("2 reports merged")).toBeNull();
    expect(screen.getByText("2 log at Behala chourasta need boat")).toBeInTheDocument();

    // Load duplicate demo button loads 8 messages into bulk mode
    await user.click(screen.getByRole("button", { name: /load duplicate demo/i }));
    expect(screen.getByText("8 messages")).toBeInTheDocument();
  });

  it("renders Suggested response plan with Suggestion only notice, Verify first blockers, zero forbidden buttons, and updates on Confirm, Reject, and Unmerge", async () => {
    const user = userEvent.setup();
    const dumDumId = "550e8400-e29b-41d4-a716-446655440951";
    const behalaId = "550e8400-e29b-41d4-a716-446655440952";
    const behalaMember2Id = "550e8400-e29b-41d4-a716-446655440953";

    const dumDumReport = makeStoredReport({
      id: dumDumId,
      cluster_id: dumDumId,
      maskedText: "call me on [REDACTED_PHONE] we are stuck at Dum Dum",
      verification_status: "needs_verification",
      verification_reasons: ["Missing critical information"],
      ai_snapshot: {
        messageId: dumDumId,
        language: "english",
        location: "Dum Dum",
        people_count: null,
        injuries: null,
        injury_detail: null,
        resources_needed: [],
        urgency: "high",
        confidence: 0.75,
        reason: "Citizen stuck at Dum Dum.",
        evidence_quotes: [{ field: "location", quote: "Dum Dum" }],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
      extraction: {
        messageId: dumDumId,
        language: "english",
        location: "Dum Dum",
        people_count: null,
        injuries: null,
        injury_detail: null,
        resources_needed: [],
        urgency: "high",
        confidence: 0.75,
        reason: "Citizen stuck at Dum Dum.",
        evidence_quotes: [{ field: "location", quote: "Dum Dum" }],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
      prioritization: {
        messageId: dumDumId,
        urgency: "high",
        priority_score: 35,
        priority_factors: ["Immediate life-threat cue (+35)"],
        priority_reason: "Citizen stuck at Dum Dum.",
        suspected_prank_or_injection: false,
        prioritizer_mode: "fallback",
        fallback_reason: null,
        disagreement_flagged: false,
      },
      final_urgency: "high",
    });

    const b1Ext = {
      messageId: behalaId,
      language: "hindi" as const,
      location: "Behala chowrasta",
      people_count: 3,
      injuries: null,
      injury_detail: null,
      resources_needed: ["boat" as const],
      urgency: "high" as const,
      confidence: 0.95,
      reason: "3 trapped at Behala chowrasta.",
      evidence_quotes: [{ field: "location" as const, quote: "Behala chowrasta" }],
      extraction_mode: "gemini" as const,
      fallback_reason: null,
    };
    const b2Ext = {
      messageId: behalaMember2Id,
      language: "hindi" as const,
      location: "Behala chourasta",
      people_count: 2,
      injuries: true,
      injury_detail: "minor cut",
      resources_needed: ["ambulance" as const],
      urgency: "critical" as const,
      confidence: 0.85,
      reason: "2 injured at Behala chourasta.",
      evidence_quotes: [{ field: "location" as const, quote: "Behala chourasta" }],
      extraction_mode: "gemini" as const,
      fallback_reason: null,
    };

    const mergedBehala = makeStoredReport({
      id: behalaId,
      cluster_id: behalaId,
      maskedText: "3 log fase hain Behala chowrasta need boat",
      ai_snapshot: b1Ext,
      extraction: {
        ...b1Ext,
        injuries: true,
        resources_needed: ["boat", "ambulance"],
        urgency: "critical",
      },
      member_report_ids: [behalaId, behalaMember2Id],
      members: [
        {
          id: behalaId,
          maskedText: "3 log fase hain Behala chowrasta need boat",
          receivedAt: "2026-12-05T10:00:00.000Z",
          ai_snapshot: b1Ext,
          extraction: b1Ext,
          prioritization: null,
          audit: null,
          final_urgency: "high",
          operator_overrides: null,
          verification_status: "pending",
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
          id: behalaMember2Id,
          maskedText: "2 injured at Behala chourasta need ambulance",
          receivedAt: "2026-12-05T10:05:00.000Z",
          ai_snapshot: b2Ext,
          extraction: b2Ext,
          prioritization: null,
          audit: null,
          final_urgency: "critical",
          operator_overrides: null,
          verification_status: "pending",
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
      ],
      merged: true,
      dedupe_decision: "merged",
      verification_status: "pending",
      verification_reasons: [],
      final_urgency: "critical",
    });

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 4,
        reports: [dumDumReport, mergedBehala],
        lastRunSummary: null,
      })
    );

    renderApp();

    // Section 6(b): Priority vs score mismatch note displayed on Dum Dum card
    expect(
      screen.getByText(/Raised from Medium: threat cue "stuck" detected\./i)
    ).toBeInTheDocument();

    const planRegion = screen.getByRole("region", {
      name: /suggested response plan/i,
    });
    const planItems = within(planRegion).getAllByRole("listitem").filter((li) =>
      li.closest("ol") !== null && li.parentElement?.tagName === "OL"
    );
    // 2 teams on mergedBehala (Medical + Water Rescue) + 1 Assessment team on Dum Dum = 3 rows
    expect(planItems).toHaveLength(3);
    for (const row of planItems) {
      expect(row).toHaveTextContent("Suggestion only. Not dispatched.");
    }
    expect(
      within(planRegion).getByText("Assessment Team: confirm needs")
    ).toBeInTheDocument();
    expect(within(planRegion).getAllByText("not specified").length).toBeGreaterThanOrEqual(
      1
    );
    expect(
      within(planRegion).getByText(/Verify first — after verification/i)
    ).toBeInTheDocument();

    // Confirm Dum Dum -> clears Verify first for Dum Dum in local recomputed plan
    const dumDumCard = document.getElementById(`report-card-${dumDumId}`)!;
    await user.click(
      within(dumDumCard).getByRole("button", { name: /^confirm$/i })
    );
    await waitFor(() => {
      expect(
        within(planRegion).queryByText(/Verify first — after verification/i)
      ).toBeNull();
    });

    // Reject Dum Dum -> Dum Dum assessment row disappears from plan
    await user.click(
      within(dumDumCard).getByRole("button", { name: /^reject$/i })
    );
    await user.click(
      within(dumDumCard).getByRole("button", { name: /confirm reject/i })
    );
    expect(
      within(planRegion).queryByText("Assessment Team: confirm needs")
    ).toBeNull();

    // Unmerge Behala -> Behala splits into two separate cluster plans cleanly
    const behalaCard = document.getElementById(`report-card-${behalaId}`)!;
    await user.click(
      within(behalaCard).getByRole("button", { name: /^unmerge$/i })
    );
    expect(
      within(planRegion).getAllByRole("link", { name: /behala/i })
    ).toHaveLength(2);
    expect(
      screen.queryByRole("button", {
        name: /dispatch|assign|send|approve|deploy|notify/i,
      })
    ).toBeNull();
  });

  it("shows yellow fallback banner only for the latest run and hides it after a clean run or clearing reports", async () => {
    const user = userEvent.setup();
    const makeMockTriageResp = (fallbackUsed: boolean, text: string, id: string) => ({
      promptVersion: "extractor.v1",
      model: "gemini-3.5-flash-lite",
      fallback_used: fallbackUsed,
      summary: fallbackUsed ? { gemini: 0, fallback: 1 } : { gemini: 1, fallback: 0 },
      results: [
        {
          messageId: id,
          maskedText: text,
          piiRedactedCount: 0,
          injectionSignals: [],
          extraction: {
            messageId: id,
            language: "english",
            location: "Behala",
            people_count: 2,
            injuries: false,
            injury_detail: null,
            resources_needed: ["water"],
            urgency: "medium",
            confidence: 0.9,
            reason: "Clean report at Behala.",
            evidence_quotes: [{ field: "location", quote: "Behala" }],
            extraction_mode: fallbackUsed ? "fallback" : "gemini",
            fallback_reason: fallbackUsed ? "GEMINI_429" : null,
          },
        },
      ],
    });

    let triageCallCount = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === "/api/plan") {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            plans: [],
            planner_mode: "fallback",
            fallback_reason: null,
            model: "gemini-3.5-flash-lite",
          }),
        };
      }

      triageCallCount += 1;
      if (triageCallCount === 1) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () =>
            makeMockTriageResp(
              true,
              "Batch 1 fallback",
              "550e8400-e29b-41d4-a716-446655440991"
            ),
        };
      }
      if (triageCallCount === 2) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () =>
            makeMockTriageResp(
              false,
              "Batch 2 clean",
              "550e8400-e29b-41d4-a716-446655440992"
            ),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () =>
          makeMockTriageResp(
            true,
            "Batch 3 fallback",
            "550e8400-e29b-41d4-a716-446655440993"
          ),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderApp();
    const input = screen.getByLabelText(/citizen emergency message/i);

    // Run 1: fallback_used = true -> yellow banner shown
    await user.type(input, "Batch 1 message");
    await user.click(screen.getByRole("button", { name: /analyse message/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/AI service unavailable for some messages/i)
      ).toBeInTheDocument();
    });

    // Run 2: fallback_used = false -> yellow banner disappears immediately
    await user.type(input, "Batch 2 message");
    await user.click(screen.getByRole("button", { name: /analyse message/i }));
    await waitFor(() => {
      expect(screen.getByText("Batch 2 clean")).toBeInTheDocument();
    });
    expect(
      screen.queryByText(/AI service unavailable for some messages/i)
    ).toBeNull();

    // Run 3: fallback_used = true -> banner returns -> Clear all reports removes it
    await user.type(input, "Batch 3 message");
    await user.click(screen.getByRole("button", { name: /analyse message/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/AI service unavailable for some messages/i)
      ).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /clear all reports/i }));
    await user.click(screen.getByRole("button", { name: /yes, clear all/i }));
    expect(
      screen.queryByText(/AI service unavailable for some messages/i)
    ).toBeNull();
  });

  it("renders hostile XSS payloads, javascript: URLs, HTML entities, long text, and RTL overrides safely as plain text with zero HTML elements or handlers", async () => {
    const user = userEvent.setup();
    const xssScript = '<script>window.__xss=1;alert("xss")</script>';
    const xssImg = '<img src=x onerror=alert("img")>';
    const jsUrl = "javascript:alert(document.cookie)";
    const htmlEntities = "&lt;b&gt;bold&lt;/b&gt; &amp;amp;";
    const longToken = "X".repeat(820);
    const rtlPayload = "\u202Egnitset_ltr\u202C";

    const hostileId = "550e8400-e29b-41d4-a716-446655440888";
    const hostileReport = makeStoredReport({
      id: hostileId,
      cluster_id: hostileId,
      maskedText: `${xssScript} ${xssImg} ${jsUrl} ${htmlEntities} ${rtlPayload} ${longToken}`,
      extraction: {
        messageId: hostileId,
        language: "mixed",
        location: `${xssImg} Behala ${rtlPayload}`,
        people_count: 2,
        injuries: true,
        injury_detail: `${xssScript} injury ${jsUrl}`,
        resources_needed: ["medical"],
        urgency: "critical",
        confidence: 0.9,
        reason: `Reason ${xssScript} ${htmlEntities}`,
        evidence_quotes: [
          { field: "location", quote: `Quote ${xssImg} ${jsUrl}` },
        ],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
      ai_snapshot: {
        messageId: hostileId,
        language: "mixed",
        location: `${xssImg} Behala ${rtlPayload}`,
        people_count: 2,
        injuries: true,
        injury_detail: `${xssScript} injury ${jsUrl}`,
        resources_needed: ["medical"],
        urgency: "critical",
        confidence: 0.9,
        reason: `Reason ${xssScript} ${htmlEntities}`,
        evidence_quotes: [
          { field: "location", quote: `Quote ${xssImg} ${jsUrl}` },
        ],
        extraction_mode: "gemini",
        fallback_reason: null,
      },
      prioritization: {
        messageId: hostileId,
        urgency: "critical",
        priority_score: 88,
        priority_factors: [`Factor ${xssImg} ${jsUrl}`],
        priority_reason: `Priority ${xssScript} ${rtlPayload}`,
        suspected_prank_or_injection: true,
        prioritizer_mode: "gemini",
        fallback_reason: null,
        disagreement_flagged: false,
      },
      audit: {
        messageId: hostileId,
        verdict: "needs_review",
        hallucination_flags: ["INJECTION_CONTAMINATION"],
        quarantined_fields: ["location"],
        quarantine_details: [
          {
            field: "location",
            removed_value: xssImg,
            reason: `Removed ${xssScript}`,
          },
        ],
        invariant_violations: [],
        needs_human_verification: true,
        verification_reasons: [`Flag ${xssImg} ${jsUrl}`],
        audit_notes: `Audit ${xssScript} ${htmlEntities}`,
        auditor_mode: "gemini_plus_rules",
        fallback_reason: null,
      },
      verification_reasons: [`Verify ${xssImg} ${jsUrl}`],
      event_log: [
        {
          at: "2026-12-05T01:10:00.000Z",
          action: `Event ${xssScript}`,
          detail: `Detail ${xssImg} ${rtlPayload}`,
        },
      ],
      merged: true,
      member_report_ids: [hostileId, "550e8400-e29b-41d4-a716-446655440889"],
      members: [
        {
          id: hostileId,
          maskedText: `Member1 ${xssScript}`,
          receivedAt: "2026-12-05T01:10:00.000Z",
          ai_snapshot: null,
          extraction: null,
          prioritization: null,
          audit: null,
          final_urgency: "critical",
          operator_overrides: null,
          verification_status: "needs_verification",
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
      ],
      possible_duplicate_reason: `Dup ${xssImg} ${jsUrl}`,
      cluster_audit_notes: [`Cluster ${xssScript}`],
      people_count_note: `People ${htmlEntities}`,
    });

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 4,
        reports: [hostileReport],
        lastRunSummary: null,
        plans: [
          {
            clusterId: hostileId,
            suggestion_only: true,
            suggested_teams: [
              {
                priority_order: 1,
                team_name: `Team ${xssScript}`,
                resource_category: "medical",
                suggested_units: `Units ${xssImg}`,
                rationale: `Plan ${xssScript} ${jsUrl} ${htmlEntities}`,
              },
            ],
            operator_checklist: [`Check ${xssImg} ${rtlPayload}`],
            requires_verification_first: true,
            verification_blockers: [`Blocker ${xssScript}`],
            planner_mode: "gemini",
            fallback_reason: null,
          },
        ],
        plannerSummary: {
          planner_mode: "gemini",
          cluster_count: 1,
          fallback_reason: null,
        },
      })
    );

    const { container } = render(
      <ReportsProvider>
        <IncidentCard report={hostileReport} />
        <SuggestedTeamsList />
      </ReportsProvider>
    );

    // Expand all collapsible sections so every UI-rendered field is in the DOM
    for (const toggleName of [
      /merged reports/i,
      /evidence & audit/i,
      /show extraction details/i,
      /history/i,
    ]) {
      const btn = screen.queryByRole("button", { name: toggleName });
      if (btn) {
        await user.click(btn);
      }
    }

    expect(container.querySelectorAll("script")).toHaveLength(0);
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(
      container.querySelectorAll("[onerror], [onclick], [onload], [onmouseover]")
    ).toHaveLength(0);
    for (const anchor of Array.from(container.querySelectorAll("a"))) {
      expect(anchor.getAttribute("href") ?? "").not.toMatch(/^\s*javascript:/i);
    }

    expect(container.textContent).toContain(xssScript);
    expect(container.textContent).toContain(xssImg);
    expect(container.textContent).toContain(jsUrl);
    expect(container.textContent).toContain(htmlEntities);
    expect(container.textContent).toContain(longToken);
    expect(container.textContent).toContain(rtlPayload);
  });
});
