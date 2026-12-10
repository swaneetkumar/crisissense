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

interface FakeLeafletTracker {
  mapCalls: Array<{ el: HTMLElement; options?: unknown }>;
  setViewCalls: Array<{ center: [number, number]; zoom: number; options?: unknown }>;
  fitBoundsCalls: Array<{ coords: unknown; options?: unknown }>;
  tileUrl: string | null;
  tileHandlers: Record<string, Array<() => void>>;
  mapHandlers: Record<string, Array<(ev: { latlng: { lat: number; lng: number } }) => void>>;
  markers: Array<{
    latlng: [number, number];
    options?: Record<string, unknown>;
    popupEl: HTMLElement | null;
  }>;
  clearLayersCount: number;
  removeCount: number;
}

const tracker: FakeLeafletTracker = {
  mapCalls: [],
  setViewCalls: [],
  fitBoundsCalls: [],
  tileUrl: null,
  tileHandlers: {},
  mapHandlers: {},
  markers: [],
  clearLayersCount: 0,
  removeCount: 0,
};

function resetLeafletTracker() {
  tracker.mapCalls = [];
  tracker.setViewCalls = [];
  tracker.fitBoundsCalls = [];
  tracker.tileUrl = null;
  tracker.tileHandlers = {};
  tracker.mapHandlers = {};
  tracker.markers = [];
  tracker.clearLayersCount = 0;
  tracker.removeCount = 0;
}

vi.mock("leaflet/dist/leaflet.css", () => ({}));

vi.mock("leaflet", () => {
  const fakeL = {
    map: vi.fn((el: HTMLElement, options?: unknown) => {
      tracker.mapCalls.push({ el, options });
      return {
        setView: vi.fn(
          (center: [number, number], zoom: number, viewOpts?: unknown) => {
            tracker.setViewCalls.push({ center, zoom, options: viewOpts });
          }
        ),
        fitBounds: vi.fn((coords: unknown, fitOpts?: unknown) => {
          tracker.fitBoundsCalls.push({ coords, options: fitOpts });
        }),
        on: vi.fn(
          (
            type: string,
            fn: (ev: { latlng: { lat: number; lng: number } }) => void
          ) => {
            tracker.mapHandlers[type] = tracker.mapHandlers[type] ?? [];
            tracker.mapHandlers[type]!.push(fn);
          }
        ),
        remove: vi.fn(() => {
          tracker.removeCount += 1;
        }),
      };
    }),
    tileLayer: vi.fn((url: string) => {
      tracker.tileUrl = url;
      return {
        on: vi.fn((type: string, fn: () => void) => {
          tracker.tileHandlers[type] = tracker.tileHandlers[type] ?? [];
          tracker.tileHandlers[type]!.push(fn);
        }),
        addTo: vi.fn(),
      };
    }),
    layerGroup: vi.fn(() => ({
      addTo: vi.fn(),
      clearLayers: vi.fn(() => {
        tracker.clearLayersCount += 1;
        tracker.markers = [];
      }),
    })),
    divIcon: vi.fn((options: Record<string, unknown>) => options),
    marker: vi.fn(
      (latlng: [number, number], options?: Record<string, unknown>) => {
        const entry: (typeof tracker.markers)[number] = {
          latlng,
          options,
          popupEl: null,
        };
        tracker.markers.push(entry);
        const mObj = {
          bindPopup: vi.fn((el: HTMLElement) => {
            entry.popupEl = el;
            return mObj;
          }),
          addTo: vi.fn(() => mObj),
        };
        return mObj;
      }
    ),
    latLngBounds: vi.fn((coords: [number, number][]) => ({
      coords,
      isValid: () => coords.length > 0,
    })),
  };

  return { default: fakeL };
});

import { ReportsProvider } from "@/components/ReportsProvider";
import { TriageConsole } from "@/components/TriageConsole";
import {
  createIncidentPopupElement,
  createUrgencyMarkerElement,
  OSM_ATTRIBUTION,
  VerifiedIncidentMap,
} from "@/components/VerifiedIncidentMap";
import {
  assertVerifiedLocationsOnly,
  buildVerifiedMapModel,
  GAZETTEER_PLACES,
  matchLocationToGazetteer,
} from "@/lib/gazetteer";
import {
  applyTriageResponseToReports,
  confirmReport,
  editReport,
  getVerifiedLocations,
  rejectReport,
  removeReportOperatorPin,
  saveStoredState,
  setReportOperatorPin,
  STORAGE_KEY,
  type StoredReport,
} from "@/lib/store";
import type { Urgency, VerificationStatus } from "@/schemas/common";

function makeReport(overrides: {
  id?: string;
  maskedText?: string;
  location?: string | null;
  urgency?: Urgency;
  status?: VerificationStatus;
  people_count?: number | null;
  resources_needed?: Array<
    "boat" | "ambulance" | "medical" | "food" | "water" | "shelter" | "rescue_team" | "other"
  >;
  reason?: string;
  source?: "gemini" | "fallback";
  merged?: boolean;
  memberIds?: string[];
  reportOrigin?: "operator" | "simulation";
  receivedAt?: string;
}): StoredReport {
  const id = overrides.id ?? "550e8400-e29b-41d4-a716-446655441001";
  const location = overrides.location === undefined ? "Behala Chowrasta" : overrides.location;
  const urgency = overrides.urgency ?? "high";
  const extraction = {
    messageId: id,
    language: "english" as const,
    location,
    people_count: overrides.people_count ?? 2,
    injuries: null,
    injury_detail: null,
    resources_needed: overrides.resources_needed ?? ["boat"],
    urgency,
    confidence: 0.9,
    reason: overrides.reason ?? "Flood rescue needed.",
    evidence_quotes: location ? [{ field: "location" as const, quote: location }] : [],
    extraction_mode: overrides.source ?? ("gemini" as const),
    fallback_reason: null,
  };

  return {
    id,
    maskedText: overrides.maskedText ?? `Incident at ${location ?? "unknown"}`,
    receivedAt: overrides.receivedAt ?? "2026-12-10T01:00:00.000Z",
    ai_snapshot: extraction,
    extraction,
    prioritization: {
      messageId: id,
      urgency,
      priority_score: urgency === "critical" ? 85 : urgency === "high" ? 65 : urgency === "medium" ? 35 : 15,
      priority_factors: ["Test cue"],
      priority_reason: overrides.reason ?? "Flood rescue needed.",
      suspected_prank_or_injection: false,
      disagreement_flagged: false,
      prioritizer_mode: "gemini",
      fallback_reason: null,
    },
    audit: null,
    final_urgency: urgency,
    operator_overrides: null,
    verification_status: overrides.status ?? "confirmed",
    previous_verification_status: null,
    verification_reasons: [],
    event_log: [],
    source: overrides.source ?? "gemini",
    fallback_reason: null,
    error: null,
    errorCode: null,
    promptVersion: "extractor.v1",
    model: "gemini-3.5-flash-lite",
    piiRedactedCount: 0,
    injectionSignals: [],
    cluster_id: id,
    member_report_ids: overrides.memberIds ?? [id],
    members: [],
    merged: overrides.merged ?? false,
    dedupe: null,
    dedupe_decision: overrides.merged ? "merged" : "new_cluster",
    possible_duplicate_of: null,
    possible_duplicate_reason: null,
    people_count_note: null,
    cluster_audit_notes: [],
    report_origin: overrides.reportOrigin ?? "operator",
  };
}

describe("Phase 11d Verified Incidents Map, Gazetteer, & Safety", () => {
  beforeEach(() => {
    resetLeafletTracker();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).matchMedia;
    window.localStorage.clear();
  });

  it("enforces selector & data-layer boundary: plots only confirmed/edited non-null locations, merged clusters once, and throws if unverified/rejected/null leaked in", () => {
    const pending = makeReport({
      id: "550e8400-e29b-41d4-a716-446655440010",
      location: "Behala",
      status: "pending",
    });
    const needsVerif = makeReport({
      id: "550e8400-e29b-41d4-a716-446655440011",
      location: "Salt Lake",
      status: "needs_verification",
    });
    const rejected = makeReport({
      id: "550e8400-e29b-41d4-a716-446655440012",
      location: "Dum Dum",
      status: "rejected",
    });
    const confirmedNullLoc = makeReport({
      id: "550e8400-e29b-41d4-a716-446655440013",
      location: null,
      status: "confirmed",
    });
    const confirmedMerged = makeReport({
      id: "550e8400-e29b-41d4-a716-446655440014",
      location: "Garia More",
      status: "confirmed",
      merged: true,
      memberIds: [
        "550e8400-e29b-41d4-a716-446655440014",
        "550e8400-e29b-41d4-a716-446655440015",
      ],
    });
    const edited = editReport(
      makeReport({
        id: "550e8400-e29b-41d4-a716-446655440016",
        location: "Behala",
        status: "needs_verification",
      }),
      {
        location: "Tollygunge Metro",
        people_count: 4,
        injuries: false,
        injury_detail: null,
        resources_needed: ["boat"],
        urgency: "critical",
      }
    );

    const allReports = [
      pending,
      needsVerif,
      rejected,
      confirmedNullLoc,
      confirmedMerged,
      edited,
    ];
    const verified = getVerifiedLocations(allReports);

    // Strictly excludes pending, needs_verification, rejected, and confirmed null-location
    expect(verified.map((v) => v.report.id)).toEqual([
      confirmedMerged.id,
      edited.id,
    ]);

    const model = buildVerifiedMapModel(verified, 5);
    expect(model.mappedMarkers).toHaveLength(2);
    // Edited report uses edited location "Tollygunge Metro", not AI "Behala"
    expect(model.mappedMarkers[0]!.location).toBe("Tollygunge Metro");
    expect(model.mappedMarkers[0]!.urgency).toBe("critical");
    expect(model.mappedMarkers[1]!.location).toBe("Garia More");

    // Hard data-layer invariant throws if anyone bypasses getVerifiedLocations()
    expect(() =>
      assertVerifiedLocationsOnly([
        { report: pending, location: "Behala", urgency: "high" },
      ])
    ).toThrow(/Map data invariant violation/);
    expect(() =>
      assertVerifiedLocationsOnly([
        { report: rejected, location: "Dum Dum", urgency: "high" },
      ])
    ).toThrow(/Map data invariant violation/);
    expect(() =>
      assertVerifiedLocationsOnly([
        { report: confirmedNullLoc, location: "", urgency: "high" },
      ])
    ).toThrow(/Map data invariant violation/);
  });

  it("matches local approximate gazetteer on exact, variants, and fillers while blocking generic-only, missing, or ambiguous locations", () => {
    expect(GAZETTEER_PLACES.length).toBeGreaterThanOrEqual(30);
    for (const p of GAZETTEER_PLACES) {
      expect(p.approximate).toBe(true);
    }

    // Exact & variants
    expect(matchLocationToGazetteer("Behala Chowrasta")).toMatchObject({
      matched: true,
      place: { name: "Behala Chowrasta", approximate: true },
    });
    expect(matchLocationToGazetteer("sector 5 Salt Lake")).toMatchObject({
      matched: true,
      place: { name: "Salt Lake Sector 5", approximate: true },
    });
    expect(matchLocationToGazetteer("Behala chourasta ke pass")).toMatchObject({
      matched: true,
      place: { name: "Behala Chowrasta" },
    });
    expect(matchLocationToGazetteer("Behla chowrasta")).toMatchObject({
      matched: true,
      place: { name: "Behala Chowrasta" },
    });
    expect(matchLocationToGazetteer("Howrah Stn")).toMatchObject({
      matched: true,
      place: { name: "Howrah Station" },
    });
    expect(matchLocationToGazetteer("New Town relief camp")).toMatchObject({
      matched: true,
      place: { name: "New Town" },
    });
    expect(matchLocationToGazetteer("Chingrighata more")).toMatchObject({
      matched: true,
      place: { name: "Chingrighata" },
    });

    // Generic-only tokens must NOT match
    expect(matchLocationToGazetteer("station").matched).toBe(false);
    expect(matchLocationToGazetteer("more").matched).toBe(false);
    expect(matchLocationToGazetteer("sector 5").matched).toBe(false);
    expect(matchLocationToGazetteer("relief camp").matched).toBe(false);

    // Ambiguous two-area phrases must NOT match
    const ambig = matchLocationToGazetteer("Between Behala and Garia");
    expect(ambig.matched).toBe(false);

    // Sector conflict does not pick Sector 5 for Sector 3
    const sec3 = matchLocationToGazetteer("Salt Lake Sector 3");
    if (sec3.matched) {
      expect(sec3.place.name).toBe("Salt Lake");
    }

    // Unlisted custom place stays unmapped cleanly
    expect(matchLocationToGazetteer("Nandanpara alley")).toEqual({
      matched: false,
      place: null,
      reason: "No matching place in the local gazetteer",
    });
  });

  it("validates manual operator pins inside India bounds, preserves ai_snapshot, logs events, and supports removal", () => {
    const confirmed = confirmReport(
      makeReport({
        id: "550e8400-e29b-41d4-a716-446655440030",
        location: "Custom local creek",
        status: "needs_verification",
      })
    );
    const originalAiLocation = confirmed.ai_snapshot?.location;

    // Outside India rejected with clear error
    const londonRes = setReportOperatorPin(confirmed, {
      lat: 51.5072,
      lng: -0.1276,
    });
    expect(londonRes.ok).toBe(false);
    if (!londonRes.ok) {
      expect(londonRes.error).toMatch(/within India|inside India/i);
    }

    const nanRes = setReportOperatorPin(confirmed, {
      lat: Number.NaN,
      lng: 88.36,
    });
    expect(nanRes.ok).toBe(false);

    // Inside India accepted, preserves ai_snapshot, logs event
    const validRes = setReportOperatorPin(
      confirmed,
      { lat: 22.54, lng: 88.34 },
      "2026-12-10T02:00:00.000Z"
    );
    expect(validRes.ok).toBe(true);
    if (validRes.ok) {
      expect(validRes.report.operator_overrides?.operator_pin).toEqual({
        lat: 22.54,
        lng: 88.34,
        set_at: "2026-12-10T02:00:00.000Z",
      });
      expect(validRes.report.ai_snapshot?.location).toBe(originalAiLocation);
      expect(validRes.report.event_log.some((e) => /placed map pin/i.test(e.action))).toBe(true);

      // Pin removes cleanly
      const removed = removeReportOperatorPin(
        validRes.report,
        "2026-12-10T02:05:00.000Z"
      );
      expect(removed.operator_overrides?.operator_pin).toBeNull();
      expect(removed.ai_snapshot?.location).toBe(originalAiLocation);
      expect(removed.event_log.some((e) => /removed map pin/i.test(e.action))).toBe(true);
    }
  });

  it("renders empty state, never calls fetch, escapes hostile popup strings, emphasizes marker shapes/urgency labels, and handles tile errors", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <ReportsProvider>
        <VerifiedIncidentMap />
      </ReportsProvider>
    );

    expect(
      screen.getByText(
        "No verified locations yet. Confirm or edit a report to see it here."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("0 verified of 0 total reports")).toBeInTheDocument();
    expect(screen.getByText(OSM_ATTRIBUTION)).toBeInTheDocument();
    expect(tracker.setViewCalls.at(-1)?.center).toEqual([22.45, 88.35]);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Verify marker SVG elements encode distinct shape & accessible urgency labels without HTML strings
    const critIcon = createUrgencyMarkerElement({
      urgency: "critical",
      location: "Sealdah",
      precisionLabel: "Approximate location",
    });
    expect(critIcon.getAttribute("aria-label")).toBe(
      "Critical urgency: Sealdah (Approximate location)"
    );
    expect(critIcon.textContent).toContain("C");

    // Hostile XSS string inside popup must render strictly as escaped text node
    const hostileGoTo = vi.fn();
    const popupEl = createIncidentPopupElement(
      {
        id: "hostile-1",
        report: makeReport({ id: "hostile-1" }),
        urgency: "critical",
        location: '<img src=x onerror="alert(1)">',
        reason: '<script>window.__xss=1;</script> Trapped at roof',
        peopleCount: null,
        resourcesNeeded: [],
        sourceLabel: "Rule-based fallback",
        isSimulated: true,
        lat: 22.57,
        lng: 88.36,
        coordinateSource: "operator_pin",
        precisionLabel: "Operator pin",
        matchedPlaceName: null,
        priorityScore: 90,
        receivedAt: "2026-12-10T01:00:00.000Z",
      },
      { onGoToCard: hostileGoTo }
    );
    expect(popupEl.querySelector("script")).toBeNull();
    expect(popupEl.querySelector("img")).toBeNull();
    expect(popupEl.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(popupEl.textContent).toContain("Unknown");
    expect(popupEl.textContent).toContain("None stated");
    expect(popupEl.textContent).toContain("Operator pin");
    expect(popupEl.textContent).toContain("Simulated");

    // Simulate OSM tile failure -> error alert renders without hiding list/UI
    act(() => {
      for (const fn of tracker.tileHandlers.tileerror ?? []) {
        fn();
      }
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/tiles failed to load/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("supports end-to-end Map tab, Verified-but-not-mapped Pin on map, Go to card focus, simulated report gating, and prefers-reduced-motion", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const lowGazetteer = makeReport({
      id: "550e8400-e29b-41d4-a716-446655442001",
      maskedText: "Need drinking water at Diamond Harbour",
      location: "Diamond Harbour",
      urgency: "low",
      status: "confirmed",
      reportOrigin: "simulation",
    });
    const critUnmapped = makeReport({
      id: "550e8400-e29b-41d4-a716-446655442002",
      maskedText: "Collapse near Unlisted Para lane",
      location: "Unlisted Para lane",
      urgency: "critical",
      status: "confirmed",
    });
    const unverifiedSim = makeReport({
      id: "550e8400-e29b-41d4-a716-446655442003",
      maskedText: "Unconfirmed simulated Behala flood",
      location: "Behala",
      urgency: "high",
      status: "needs_verification",
      reportOrigin: "simulation",
    });
    const rejectedReport = rejectReport(
      makeReport({
        id: "550e8400-e29b-41d4-a716-446655442004",
        location: "Dum Dum",
        urgency: "medium",
        status: "confirmed",
      })
    );

    // Sanity check batch apply works with empty triage mock
    expect(applyTriageResponseToReports([], {
      results: [],
      promptVersion: "extractor.v1",
      model: "gemini-3.5-flash-lite",
      fallback_used: false,
      summary: { gemini: 0, fallback: 0 },
    }).reports).toHaveLength(0);

    saveStoredState({
      version: 4,
      reports: [lowGazetteer, critUnmapped, unverifiedSim, rejectedReport],
      lastRunSummary: null,
      plans: [],
      plannerSummary: null,
    });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeTruthy();

    render(
      <ReportsProvider>
        <TriageConsole />
      </ReportsProvider>
    );

    // Switch to Map tab
    fireEvent.click(screen.getByRole("tab", { name: /^Map/i }));
    const mapHeading = await screen.findByRole("heading", {
      name: /Verified Incidents Map/i,
    });
    expect(mapHeading).toBeInTheDocument();

    // 2 verified (lowGazetteer, critUnmapped) out of 3 active (rejected excluded)
    expect(screen.getByText("2 verified of 3 total reports")).toBeInTheDocument();
    // 1 plotted initially (Diamond Harbour with Simulated badge), unverified Behala never appears
    expect(tracker.markers).toHaveLength(1);
    const plottedSection = screen.getByRole("region", {
      name: /Plotted verified locations/i,
    });
    expect(within(plottedSection).getByText("Diamond Harbour")).toBeInTheDocument();
    expect(within(plottedSection).getByText("Approximate location")).toBeInTheDocument();
    expect(within(plottedSection).getByText("Simulated")).toBeInTheDocument();
    expect(within(plottedSection).queryByText("Behala")).not.toBeInTheDocument();
    expect(within(plottedSection).queryByText("Dum Dum")).not.toBeInTheDocument();

    // prefers-reduced-motion passed animate: false
    expect(tracker.setViewCalls.at(-1)?.options).toEqual({ animate: false });

    // Unmapped verified list shows "Unlisted Para lane" with "No matching place in the local gazetteer"
    const unmappedSection = screen.getByRole("region", {
      name: /Verified but not mapped/i,
    });
    expect(within(unmappedSection).getByText("Unlisted Para lane")).toBeInTheDocument();
    expect(
      within(unmappedSection).getByText("No matching place in the local gazetteer")
    ).toBeInTheDocument();

    // Click "Pin on map" on unmapped item, try outside India -> error alert, then click inside India -> plotted!
    fireEvent.click(within(unmappedSection).getByRole("button", { name: /Pin on map/i }));
    act(() => {
      for (const fn of tracker.mapHandlers.click ?? []) {
        fn({ latlng: { lat: 0, lng: 0 } });
      }
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/inside India/i);

    act(() => {
      for (const fn of tracker.mapHandlers.click ?? []) {
        fn({ latlng: { lat: 22.58, lng: 88.41 } });
      }
    });

    expect(tracker.markers).toHaveLength(2);
    // Reduced motion used animate: false on fitBounds too
    expect(tracker.fitBoundsCalls.at(-1)?.options).toMatchObject({
      animate: false,
    });

    // Plotted list sorted strictly Critical -> Low
    const plottedItems = within(plottedSection).getAllByRole("listitem");
    expect(plottedItems).toHaveLength(2);
    expect(plottedItems[0]).toHaveTextContent(/Critical/i);
    expect(plottedItems[0]).toHaveTextContent("Unlisted Para lane");
    expect(plottedItems[0]).toHaveTextContent("Operator pin");
    expect(plottedItems[1]).toHaveTextContent(/Low/i);
    expect(plottedItems[1]).toHaveTextContent("Diamond Harbour");

    // Zero forbidden dispatch/send buttons anywhere in Map view
    expect(
      screen.queryAllByRole("button", {
        name: /dispatch|assign|send|approve|deploy|notify/i,
      })
    ).toHaveLength(0);

    // Click popup "Go to card" on Critical marker -> switches back to Triage Console & focuses card
    const critMarker = tracker.markers.find(
      (m) => m.latlng[0] === 22.58 && m.latlng[1] === 88.41
    )!;
    const goToBtn = within(critMarker.popupEl!).getByRole("button", {
      name: /Go to card/i,
    });
    fireEvent.click(goToBtn);

    const cardEl = document.getElementById(`report-card-${critUnmapped.id}`);
    expect(cardEl).not.toBeNull();
    expect(document.activeElement).toBe(cardEl);

    // Map never called fetch
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
