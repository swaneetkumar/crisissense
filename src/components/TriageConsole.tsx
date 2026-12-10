"use client";

import dynamic from "next/dynamic";
import { IntakePanel } from "@/components/IntakePanel";
import { PriorityQueue } from "@/components/PriorityQueue";
import { useReports } from "@/components/ReportsProvider";
import { SimulationPanel } from "@/components/SimulationPanel";
import { SuggestedTeamsList } from "@/components/SuggestedTeamsList";
import { TrustPanel } from "@/components/TrustPanel";

const DynamicVerifiedIncidentMap = dynamic(
  () =>
    import("@/components/VerifiedIncidentMap").then(
      (mod) => mod.VerifiedIncidentMap
    ),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        className="card-surface flex items-center gap-3 p-6 text-sm font-medium text-ink-secondary"
      >
        <span
          className="h-4 w-4 shrink-0 rounded-full border-2 border-brand border-t-transparent"
          aria-hidden="true"
        />
        Loading verified incidents map...
      </div>
    ),
  }
);

export function TriageConsole() {
  const { activeConsoleTab, setActiveConsoleTab, verifiedLocations } =
    useReports();

  return (
    <div className="space-y-6">
      <div className="sticky top-[40px] z-30 -mx-1 bg-page/95 px-1 py-1.5 backdrop-blur-xs sm:static sm:mx-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <div
          role="tablist"
          aria-label="Console views"
          className="inline-flex w-full flex-wrap items-center gap-1.5 rounded-control border border-line bg-secondary p-1.5 sm:w-auto"
        >
          <button
            id="tab-triage"
            type="button"
            role="tab"
            aria-selected={activeConsoleTab === "triage"}
            aria-controls="panel-triage"
            onClick={() => setActiveConsoleTab("triage")}
            className={`focus-ring min-h-[44px] flex-1 rounded-control-sm px-4 py-2 text-xs font-semibold sm:flex-initial sm:text-sm ${
              activeConsoleTab === "triage"
                ? "bg-brand text-on-brand shadow-xs"
                : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
            }`}
          >
            Triage Console
          </button>

          <button
            id="tab-map"
            type="button"
            role="tab"
            aria-selected={activeConsoleTab === "map"}
            aria-controls="panel-map"
            onClick={() => setActiveConsoleTab("map")}
            className={`focus-ring inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-control-sm px-4 py-2 text-xs font-semibold sm:flex-initial sm:text-sm ${
              activeConsoleTab === "map"
                ? "bg-brand text-on-brand shadow-xs"
                : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
            }`}
          >
            <span>Map</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                activeConsoleTab === "map"
                  ? "bg-brand-hover text-on-brand"
                  : "border border-line-input bg-surface text-ink"
              }`}
            >
              {verifiedLocations.length}
            </span>
          </button>

          <button
            id="tab-trust"
            type="button"
            role="tab"
            aria-selected={activeConsoleTab === "trust"}
            aria-controls="panel-trust"
            onClick={() => setActiveConsoleTab("trust")}
            className={`focus-ring min-h-[44px] flex-1 rounded-control-sm px-4 py-2 text-xs font-semibold sm:flex-initial sm:text-sm ${
              activeConsoleTab === "trust"
                ? "bg-brand text-on-brand shadow-xs"
                : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
            }`}
          >
            Trust
          </button>
        </div>
      </div>

      {activeConsoleTab === "triage" && (
        <div
          id="panel-triage"
          role="tabpanel"
          aria-labelledby="tab-triage"
          className="space-y-6"
        >
          <SimulationPanel />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="min-w-0 lg:sticky lg:top-14 lg:col-span-4">
              <IntakePanel />
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-6 lg:col-span-8 xl:grid-cols-12 xl:items-start">
              <div className="min-w-0 xl:col-span-7">
                <PriorityQueue />
              </div>
              <div className="min-w-0 xl:col-span-5">
                <SuggestedTeamsList />
              </div>
            </div>
          </div>
        </div>
      )}

      {activeConsoleTab === "map" && (
        <div id="panel-map" role="tabpanel" aria-labelledby="tab-map">
          <DynamicVerifiedIncidentMap verifiedLocations={verifiedLocations} />
        </div>
      )}

      {activeConsoleTab === "trust" && (
        <div id="panel-trust" role="tabpanel" aria-labelledby="tab-trust">
          <TrustPanel />
        </div>
      )}
    </div>
  );
}
