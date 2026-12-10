"use client";

import { useId, useState } from "react";
import {
  AlertTriangle,
  FastForward,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  Table2,
  Trash2,
} from "lucide-react";
import { useReports } from "@/components/ReportsProvider";
import {
  NIGHT_SCENARIO_MESSAGES,
  SIMULATION_SPEED_OPTIONS,
  SIMULATION_TOTAL_MINUTES,
  type SimulationDataMode,
} from "@/lib/simulation";
import { THEME_COLORS } from "@/lib/theme";

const TOTAL_SCENARIO_COUNT = NIGHT_SCENARIO_MESSAGES.length;
const CHART_WIDTH = 640;
const CHART_HEIGHT = 136;
const BAR_AREA_TOP = 18;
const BAR_AREA_BOTTOM = 112;
const BAR_AREA_HEIGHT = BAR_AREA_BOTTOM - BAR_AREA_TOP;

export function SimulationPanel() {
  const {
    simState,
    simStats,
    simClockLabel,
    simAnnouncement,
    simFallbackNotice,
    simIsProcessingLive,
    playSimulationNow,
    pauseSimulationNow,
    resumeSimulationNow,
    resetSimulationNow,
    stepSimulationNow,
    changeSimulationSpeed,
    changeSimulationMode,
    clearSimulationOnly,
  } = useReports();

  const [showTimelineTable, setShowTimelineTable] = useState(false);
  const headingId = useId();
  const tableRegionId = useId();
  const hatchPatternId = useId();

  const releasedCount = simState.releasedIds.length;
  const progressPct = Math.round(
    (simState.elapsedSimMinutes / SIMULATION_TOTAL_MINUTES) * 100
  );
  const maxBucketTotal = Math.max(
    1,
    ...simStats.timelineBuckets.map((b) => b.total)
  );
  const slotWidth = CHART_WIDTH / simStats.timelineBuckets.length;

  const isRunning = simState.status === "running";
  const isPaused = simState.status === "paused";
  const isFinished = simState.status === "finished";
  const isIdle = simState.status === "idle";
  const hasSimData = releasedCount > 0 || simStats.reportsReceived > 0;

  const modeBadgeLabel =
    simState.mode === "replay"
      ? "Replay mode (no AI calls)"
      : "Live AI pipeline";

  return (
    <section
      aria-labelledby={headingId}
      className="card-surface p-4 text-ink sm:p-5"
    >
      <div className="sr-only" role="status" aria-live="polite">
        {simAnnouncement}
      </div>

      {/* Header row */}
      <div className="flex flex-col gap-3 border-b border-line pb-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-control-sm border border-brand-accent/60 bg-tint text-brand-hover">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2
              id={headingId}
              className="text-base font-bold text-ink sm:text-lg"
            >
              Simulate Night (20:00 – 06:00 Cyclone Replay)
            </h2>
            <p className="text-xs font-medium text-ink-secondary">
              {simClockLabel}
            </p>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              simState.mode === "live"
                ? "border-ver-edge bg-ver-bg text-ver-fg"
                : "border-dashed border-sim-edge bg-sim-bg text-sim-fg"
            }`}
          >
            {modeBadgeLabel}
          </span>
          {simIsProcessingLive && (
            <span className="rounded-full border border-high-edge bg-tint px-2.5 py-0.5 text-xs font-semibold text-brand-hover">
              Calling /api/triage…
            </span>
          )}
        </div>

        {/* Mode toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Simulation data mode"
            className="inline-flex flex-wrap rounded-control border border-line bg-secondary p-1"
          >
            {(
              [
                {
                  id: "replay" as SimulationDataMode,
                  label: "Replay recorded results (no AI calls)",
                },
                {
                  id: "live" as SimulationDataMode,
                  label: "Use AI pipeline (live)",
                },
              ] as const
            ).map((opt) => {
              const pressed = simState.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => changeSimulationMode(opt.id)}
                  className={`focus-ring min-h-[44px] rounded-control-sm px-3 py-1.5 text-xs font-semibold ${
                    pressed
                      ? "bg-brand text-on-brand shadow-2xs"
                      : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Simulation active banner */}
      {simState.status !== "idle" && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-dashed border-sim-edge bg-secondary px-3.5 py-2 text-xs font-semibold text-ink sm:text-sm"
        >
          <span>
            {isRunning
              ? "Simulation running. These are fictional messages."
              : isPaused
                ? "Simulation paused. These are fictional messages."
                : "Simulation finished. These are fictional messages."}
          </span>
          <span className="text-xs font-medium text-ink-secondary">
            Operator review stays manual — excluded from Trust benchmarks
          </span>
        </div>
      )}

      {/* Fallback alert banner */}
      {simFallbackNotice && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2.5 rounded-control border border-brand bg-alert-fallback px-3.5 py-2.5 text-xs font-semibold text-brand-hover"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-brand"
            aria-hidden="true"
          />
          <span>{simFallbackNotice}</span>
        </div>
      )}

      {/* Controls & Progress */}
      <div className="mt-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {(isIdle || isFinished) && (
            <button
              type="button"
              onClick={playSimulationNow}
              className="btn-primary px-3.5 py-1.5 text-xs"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {isFinished ? "Replay again" : "Play"}
            </button>
          )}

          {isRunning && (
            <button
              type="button"
              onClick={pauseSimulationNow}
              className="btn-secondary px-3.5 py-1.5 text-xs"
            >
              <Pause className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              Pause
            </button>
          )}

          {isPaused && (
            <button
              type="button"
              onClick={resumeSimulationNow}
              className="btn-primary px-3.5 py-1.5 text-xs"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Resume
            </button>
          )}

          <button
            type="button"
            onClick={stepSimulationNow}
            disabled={isFinished}
            className="btn-secondary px-3 py-1.5 text-xs"
          >
            <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
            Step to next message
          </button>

          <button
            type="button"
            onClick={resetSimulationNow}
            disabled={isIdle && !hasSimData}
            className="btn-secondary px-3 py-1.5 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>

          <button
            type="button"
            onClick={clearSimulationOnly}
            disabled={isIdle && !hasSimData}
            className="btn-danger px-3 py-1.5 text-xs"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear simulation
          </button>
        </div>

        {/* Speed controls */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-secondary">
            <FastForward className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Speed:
          </span>
          <div
            role="group"
            aria-label="Simulation speed"
            className="inline-flex rounded-control border border-line bg-secondary p-1"
          >
            {SIMULATION_SPEED_OPTIONS.map((spd) => {
              const pressed = simState.speed === spd;
              return (
                <button
                  key={spd}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => changeSimulationSpeed(spd)}
                  className={`focus-ring min-h-[44px] rounded-control-sm px-3 py-1 text-xs font-semibold ${
                    pressed
                      ? "bg-brand text-on-brand shadow-2xs"
                      : "text-ink-secondary hover:bg-tint hover:text-brand-hover"
                  }`}
                >
                  {spd}x
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mt-3.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>
            Progress: {releasedCount}/{TOTAL_SCENARIO_COUNT} messages released (
            {progressPct}%)
          </span>
          <span>
            {simState.mode === "live"
              ? `Live Gemini: ${simStats.liveGeminiMessages} · Recorded fallback: ${simStats.liveFallbackMessages + simStats.recordedReplayMessages}`
              : `Recorded replay: ${simStats.recordedReplayMessages} · Live Gemini: 0`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Night simulation progress"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={`${releasedCount} of ${TOTAL_SCENARIO_COUNT} simulated messages released, ${progressPct}% elapsed`}
          className="h-3 w-full overflow-hidden rounded-full border border-line-input bg-secondary"
        >
          <svg
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect
              x="0"
              y="0"
              width={`${progressPct}%`}
              height="100%"
              fill={THEME_COLORS.brandPrimary}
            />
          </svg>
        </div>
      </div>

      {/* Live Counters */}
      <dl
        aria-label="Simulation live counters"
        className="mt-3.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-9"
      >
        <div className="rounded-control-sm border border-line bg-page px-2.5 py-2">
          <dt className="font-medium text-ink-muted">Received</dt>
          <dd className="mt-0.5 text-base font-bold text-ink">
            {simStats.reportsReceived}
          </dd>
        </div>
        <div className="rounded-control-sm border border-crit-edge/60 bg-crit-bg px-2.5 py-2">
          <dt className="font-semibold text-crit-fg">Critical</dt>
          <dd className="mt-0.5 text-base font-bold text-crit-fg">
            {simStats.critical}
          </dd>
        </div>
        <div className="rounded-control-sm border border-high-edge/60 bg-high-bg px-2.5 py-2">
          <dt className="font-semibold text-high-fg">High</dt>
          <dd className="mt-0.5 text-base font-bold text-high-fg">
            {simStats.high}
          </dd>
        </div>
        <div className="rounded-control-sm border border-med-edge/60 bg-med-bg px-2.5 py-2">
          <dt className="font-semibold text-med-fg">Medium</dt>
          <dd className="mt-0.5 text-base font-bold text-med-fg">
            {simStats.medium}
          </dd>
        </div>
        <div className="rounded-control-sm border border-low-edge/60 bg-low-bg px-2.5 py-2">
          <dt className="font-semibold text-low-fg">Low</dt>
          <dd className="mt-0.5 text-base font-bold text-low-fg">
            {simStats.low}
          </dd>
        </div>
        <div className="rounded-control-sm border border-high-edge/60 bg-tint px-2.5 py-2">
          <dt className="font-semibold text-brand-hover">Needs verification</dt>
          <dd className="mt-0.5 text-base font-bold text-brand-hover">
            {simStats.needsVerification}
          </dd>
        </div>
        <div className="rounded-control-sm border border-merg-edge/60 bg-merg-bg px-2.5 py-2">
          <dt className="font-semibold text-merg-fg">Merged</dt>
          <dd className="mt-0.5 text-base font-bold text-merg-fg">
            {simStats.mergedClusters}
          </dd>
        </div>
        <div className="rounded-control-sm border border-rej-edge/60 bg-rej-bg px-2.5 py-2">
          <dt className="font-semibold text-rej-fg">Rejected</dt>
          <dd className="mt-0.5 text-base font-bold text-rej-fg">
            {simStats.rejected}
          </dd>
        </div>
        <div className="col-span-2 rounded-control-sm border border-line bg-page px-2.5 py-2 sm:col-span-1">
          <dt className="font-medium text-ink-muted">Avg wait unreviewed</dt>
          <dd className="mt-0.5 text-base font-bold text-ink">
            {simStats.averageWaitSimMinutes}m
          </dd>
        </div>
      </dl>

      {/* Accessible 30-Minute Timeline Chart + Table Alternative */}
      <div className="mt-4 rounded-control border border-line bg-page p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-ink">
              Incoming reports per 30 simulated minutes (stacked by urgency)
            </h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-medium text-ink-secondary">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 border border-crit-fg bg-crit-edge"
                  aria-hidden="true"
                />
                Critical (hatched)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 bg-high-edge"
                  aria-hidden="true"
                />
                High
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 bg-med-edge"
                  aria-hidden="true"
                />
                Medium
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 bg-low-edge"
                  aria-hidden="true"
                />
                Low
              </span>
            </div>
          </div>

          <button
            type="button"
            aria-expanded={showTimelineTable}
            aria-controls={tableRegionId}
            onClick={() => setShowTimelineTable((v) => !v)}
            className="btn-secondary px-3 py-1.5 text-xs"
          >
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            {showTimelineTable ? "Hide data table" : "Show data table"}
          </button>
        </div>

        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="h-32 w-full rounded-control-sm border border-line bg-surface"
          role="img"
          aria-label="Timeline chart of incoming simulated reports per 30-minute window stacked by severity"
        >
          <defs>
            <pattern
              id={hatchPatternId}
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect
                width="5"
                height="5"
                fill={THEME_COLORS.urgencyCriticalEdge}
              />
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="5"
                stroke={THEME_COLORS.urgencyCriticalBg}
                strokeWidth="1.5"
              />
            </pattern>
          </defs>

          <line
            x1="0"
            y1={BAR_AREA_BOTTOM}
            x2={CHART_WIDTH}
            y2={BAR_AREA_BOTTOM}
            stroke={THEME_COLORS.borderInput}
            strokeWidth="1.2"
          />

          {simStats.timelineBuckets.map((bucket, idx) => {
            const barWidth = Math.max(12, slotWidth - 8);
            const x = idx * slotWidth + 4;
            const criticalH =
              (bucket.critical / maxBucketTotal) * BAR_AREA_HEIGHT;
            const highH = (bucket.high / maxBucketTotal) * BAR_AREA_HEIGHT;
            const mediumH = (bucket.medium / maxBucketTotal) * BAR_AREA_HEIGHT;
            const lowH = (bucket.low / maxBucketTotal) * BAR_AREA_HEIGHT;

            const lowY = BAR_AREA_BOTTOM - lowH;
            const mediumY = lowY - mediumH;
            const highY = mediumY - highH;
            const criticalY = highY - criticalH;
            const topY = BAR_AREA_BOTTOM - (lowH + mediumH + highH + criticalH);

            return (
              <g key={bucket.label}>
                <title>
                  {`${bucket.label}: ${bucket.critical} critical, ${bucket.high} high, ${bucket.medium} medium, ${bucket.low} low (total ${bucket.total})`}
                </title>
                {bucket.low > 0 && (
                  <rect
                    x={x}
                    y={lowY}
                    width={barWidth}
                    height={lowH}
                    fill={THEME_COLORS.urgencyLowEdge}
                  />
                )}
                {bucket.medium > 0 && (
                  <rect
                    x={x}
                    y={mediumY}
                    width={barWidth}
                    height={mediumH}
                    fill={THEME_COLORS.urgencyMediumEdge}
                  />
                )}
                {bucket.high > 0 && (
                  <rect
                    x={x}
                    y={highY}
                    width={barWidth}
                    height={highH}
                    fill={THEME_COLORS.urgencyHighEdge}
                  />
                )}
                {bucket.critical > 0 && (
                  <rect
                    x={x}
                    y={criticalY}
                    width={barWidth}
                    height={criticalH}
                    fill={`url(#${hatchPatternId})`}
                  />
                )}
                {bucket.total > 0 && (
                  <text
                    x={x + barWidth / 2}
                    y={Math.max(11, topY - 4)}
                    textAnchor="middle"
                    fill={THEME_COLORS.textPrimary}
                    fontSize="9"
                    fontWeight="700"
                  >
                    {bucket.total}
                  </text>
                )}
                {idx % 2 === 0 && (
                  <text
                    x={x + barWidth / 2}
                    y={CHART_HEIGHT - 6}
                    textAnchor="middle"
                    fill={THEME_COLORS.textMuted}
                    fontSize="8"
                  >
                    {bucket.label.slice(0, 5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Text table alternative */}
        <div
          id={tableRegionId}
          className={showTimelineTable ? "mt-3 overflow-x-auto" : "sr-only"}
        >
          <table className="w-full min-w-[440px] border-collapse text-left text-xs text-ink">
            <caption className="mb-1.5 text-left font-bold text-ink">
              Incoming simulated reports per 30-minute window
            </caption>
            <thead>
              <tr className="border-b border-line bg-secondary text-ink-secondary">
                <th scope="col" className="px-2 py-1.5">
                  Window
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Critical
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  High
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Medium
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Low
                </th>
                <th scope="col" className="px-2 py-1.5 text-right">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {simStats.timelineBuckets.map((bucket) => (
                <tr
                  key={bucket.label}
                  className="border-b border-line odd:bg-surface even:bg-secondary/45"
                >
                  <th scope="row" className="px-2 py-1.5 font-semibold">
                    {bucket.label}
                  </th>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {bucket.critical}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {bucket.high}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {bucket.medium}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {bucket.low}
                  </td>
                  <td className="px-2 py-1.5 text-right font-bold tabular-nums">
                    {bucket.total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
