// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandHeader } from "@/components/CommandHeader";
import { ReportsProvider } from "@/components/ReportsProvider";
import { TriageConsole } from "@/components/TriageConsole";
import { STORAGE_KEY } from "@/lib/store";
import type { TriageResponse } from "@/schemas/api";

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

describe("Phase 11a Simulate Night UI & Safety", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("replays recorded night with ZERO network fetch calls, shows fictional banner & Simulated badges, announces critical arrivals politely, never auto-verifies, and finishes cleanly at 20x", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    renderApp();

    const simSection = screen.getByRole("region", {
      name: /Simulate Night/i,
    });

    // Default mode is Replay (no AI calls)
    expect(
      within(simSection).getByRole("button", {
        name: /Replay recorded results \(no AI calls\)/i,
      })
    ).toHaveAttribute("aria-pressed", "true");

    // Keyboard operable speed selection: choose 20x
    const speed20Btn = within(simSection).getByRole("button", { name: "20x" });
    fireEvent.click(speed20Btn);
    expect(speed20Btn).toHaveAttribute("aria-pressed", "true");

    // Step to first message (night-01) -> switches from idle to paused, shows banner + Simulated tag
    const stepBtn = within(simSection).getByRole("button", {
      name: /Step to next message/i,
    });
    fireEvent.click(stepBtn);

    expect(
      within(simSection).getByText(
        /Simulation paused\. These are fictional messages\./i
      )
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Simulated · Replay/i).length).toBeGreaterThanOrEqual(
      1
    );

    // Click Resume -> active running banner renders; never auto-confirms/edits/rejects
    const resumeBtn = within(simSection).getByRole("button", {
      name: /Resume/i,
    });
    fireEvent.click(resumeBtn);

    expect(
      within(simSection).getByText(
        /Simulation running\. These are fictional messages\./i
      )
    ).toBeInTheDocument();

    // Advance 7000ms at 20x (280 sim minutes -> into peak midnight–01:00 critical window)
    await act(async () => {
      vi.advanceTimersByTime(7200);
    });

    // Polite aria-live announces new critical arrival without stealing focus
    const liveStatus = within(simSection).getByText(
      /new critical simulated report/i
    );
    expect(liveStatus).toHaveAttribute("aria-live", "polite");
    expect(document.activeElement).not.toBe(liveStatus);

    // No dispatch buttons anywhere & zero confirmed/edited reports created automatically
    const verifiedTab = screen.getByRole("tab", { name: /^Verified/i });
    expect(within(verifiedTab).getByText("0")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /\bdispatch\b/i })
    ).not.toBeInTheDocument();

    // Pause, verify pause holds, then Resume and finish all 36 messages cleanly
    fireEvent.click(within(simSection).getByRole("button", { name: /^Pause$/i }));
    expect(
      within(simSection).getByText(
        /Simulation paused\. These are fictional messages\./i
      )
    ).toBeInTheDocument();

    fireEvent.click(within(simSection).getByRole("button", { name: /^Resume$/i }));
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });

    expect(
      within(simSection).getByText(/Simulation finished\. These are fictional messages\./i)
    ).toBeInTheDocument();
    expect(
      within(simSection).getByText(/36\/36 messages released \(100%\)/i)
    ).toBeInTheDocument();
    expect(
      within(simSection).getAllByText(/Simulated time 06:00, 10h 0m elapsed/i).length
    ).toBeGreaterThanOrEqual(1);

    // Timeline data table toggle works cleanly and renders structured rows
    const tableBtn = within(simSection).getByRole("button", {
      name: /Show data table/i,
    });
    fireEvent.click(tableBtn);
    expect(
      within(simSection).getByRole("table", {
        name: /Incoming simulated reports per 30-minute window/i,
      })
    ).toBeInTheDocument();

    // Replay mode MUST make zero network calls
    expect(fetchSpy).not.toHaveBeenCalled();

    // Still zero reports auto-confirmed by simulation
    expect(within(verifiedTab).getByText("0")).toBeInTheDocument();
  });

  it("Clear simulation removes ONLY simulated reports while preserving real operator input", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url) === "/api/plan") {
        return new Response(
          JSON.stringify({
            plans: [],
            planner_mode: "fallback",
            fallback_reason: null,
            model: "gemini-3.5-flash-lite",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      const realResponse: TriageResponse = {
        results: [
          {
            messageId: "550e8400-e29b-41d4-a716-446655447001",
            maskedText: "Real citizen message at Lake Town",
            piiRedactedCount: 0,
            injectionSignals: [],
            extraction: {
              messageId: "550e8400-e29b-41d4-a716-446655447001",
              language: "english",
              location: "Lake Town",
              people_count: 2,
              injuries: null,
              injury_detail: null,
              resources_needed: ["water"],
              urgency: "medium",
              confidence: 0.9,
              reason: "Real operator intake report at Lake Town.",
              evidence_quotes: [{ field: "location", quote: "Lake Town" }],
              extraction_mode: "gemini",
              fallback_reason: null,
            },
            final_urgency: "medium",
          },
        ],
        promptVersion: "extractor.v1",
        model: "gemini-3.5-flash-lite",
        fallback_used: false,
        summary: { gemini: 1, fallback: 0 },
      };

      return new Response(JSON.stringify(realResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    renderApp();

    // Submit a real operator message via IntakePanel
    const textarea = screen.getByLabelText(/Citizen emergency message/i);
    fireEvent.change(textarea, {
      target: { value: "Real citizen message at Lake Town" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Analyse message$/i }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      screen.getByText("Real citizen message at Lake Town")
    ).toBeInTheDocument();

    // Now step 2 simulated messages in Replay mode
    const simSection = screen.getByRole("region", { name: /Simulate Night/i });
    const stepBtn = within(simSection).getByRole("button", {
      name: /Step to next message/i,
    });
    fireEvent.click(stepBtn);
    fireEvent.click(stepBtn);

    expect(
      screen.getByText(/Heavy wind and rain starting near Esplanade/i)
    ).toBeInTheDocument();

    // Click Clear simulation -> removes ONLY simulated messages, keeps real Lake Town report
    fireEvent.click(
      within(simSection).getByRole("button", { name: /Clear simulation/i })
    );

    expect(
      screen.queryByText(/Heavy wind and rain starting near Esplanade/i)
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Real citizen message at Lake Town")
    ).toBeInTheDocument();
    const triageCalls = fetchMock.mock.calls.filter(
      ([url]) => String(url) === "/api/triage"
    );
    expect(triageCalls).toHaveLength(1);
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain("Lake Town");
  });

  it("falls back per message to recorded results on HTTP 429 and network errors in Live AI mode with clear labels", async () => {
    let callCount = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) {
        const okLive: TriageResponse = {
          results: [
            {
              messageId: "550e8400-e29b-41d4-a716-446655447101",
              maskedText:
                "Heavy wind and rain starting near Esplanade, 1 broken banner blocking side lane, need cleanup check later",
              piiRedactedCount: 0,
              injectionSignals: [],
              extraction: {
                messageId: "550e8400-e29b-41d4-a716-446655447101",
                language: "english",
                location: "Esplanade",
                people_count: null,
                injuries: null,
                injury_detail: null,
                resources_needed: [],
                urgency: "low",
                confidence: 0.92,
                reason: "Live AI: minor blocked lane near Esplanade.",
                evidence_quotes: [{ field: "location", quote: "Esplanade" }],
                extraction_mode: "gemini",
                fallback_reason: null,
              },
              final_urgency: "low",
            },
          ],
          promptVersion: "extractor.v1",
          model: "gemini-3.5-flash-lite",
          fallback_used: false,
          summary: { gemini: 1, fallback: 0 },
        };
        return new Response(JSON.stringify(okLive), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (callCount === 2) {
        return new Response(
          JSON.stringify({ code: "RATE_LIMITED", message: "Too many requests" }),
          {
            status: 429,
            headers: { "Content-Type": "application/json", "Retry-After": "60" },
          }
        );
      }

      throw new Error("Simulated network failure");
    });

    renderApp();

    const simSection = screen.getByRole("region", { name: /Simulate Night/i });
    const liveBtn = within(simSection).getByRole("button", {
      name: /Use AI pipeline \(live\)/i,
    });
    fireEvent.click(liveBtn);
    expect(liveBtn).toHaveAttribute("aria-pressed", "true");

    const stepBtn = within(simSection).getByRole("button", {
      name: /Step to next message/i,
    });

    // Step 1 -> HTTP 200 Live AI
    await act(async () => {
      fireEvent.click(stepBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(/Simulated · Live AI/i)).toBeInTheDocument();

    // Step 2 -> HTTP 429 -> falls back cleanly to recorded result with alert & label
    await act(async () => {
      fireEvent.click(stepBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      within(simSection).getByText(/AI API rate limit \(429\) reached/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Simulated · Recorded fallback/i)).toHaveLength(1);

    // Step 3 -> Network error -> falls back cleanly to recorded result with alert & label
    await act(async () => {
      fireEvent.click(stepBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      within(simSection).getByText(/Live AI service unavailable/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Simulated · Recorded fallback/i)).toHaveLength(2);
    expect(
      within(simSection).getByText(/Live Gemini: 1 · Recorded fallback: 2/i)
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
