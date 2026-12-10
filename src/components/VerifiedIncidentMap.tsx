"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  Clock,
  Info,
  MapPin,
  Trash2,
  X,
} from "lucide-react";
import { useReports } from "@/components/ReportsProvider";
import {
  buildVerifiedMapModel,
  DEFAULT_KOLKATA_MAP_VIEW,
  type MappedIncidentMarker,
  type VerifiedLocationRecord,
} from "@/lib/gazetteer";
import { getEffectiveFields } from "@/lib/store";
import { THEME_COLORS } from "@/lib/theme";
import type { Urgency } from "@/schemas/common";

export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";

const URGENCY_VISUALS: Record<
  Urgency,
  {
    label: string;
    letter: "C" | "H" | "M" | "L";
    shapeName: string;
    fillHex: string;
    textHex: string;
    ringHex: string;
    badgeClass: string;
    zOffset: number;
    Icon: typeof AlertOctagon;
  }
> = {
  critical: {
    label: "Critical",
    letter: "C",
    shapeName: "Octagon with emphasis ring",
    fillHex: THEME_COLORS.urgencyCriticalFg,
    textHex: THEME_COLORS.textOnBrand,
    ringHex: THEME_COLORS.urgencyCriticalEdge,
    badgeClass: "border-crit-edge bg-crit-bg text-crit-fg",
    zOffset: 300,
    Icon: AlertOctagon,
  },
  high: {
    label: "High",
    letter: "H",
    shapeName: "Triangle",
    fillHex: THEME_COLORS.brandPrimary,
    textHex: THEME_COLORS.textOnBrand,
    ringHex: THEME_COLORS.urgencyHighEdge,
    badgeClass: "border-high-edge bg-high-bg text-high-fg",
    zOffset: 200,
    Icon: AlertTriangle,
  },
  medium: {
    label: "Medium",
    letter: "M",
    shapeName: "Square",
    fillHex: THEME_COLORS.urgencyMediumFg,
    textHex: THEME_COLORS.textOnBrand,
    ringHex: THEME_COLORS.urgencyMediumEdge,
    badgeClass: "border-med-edge bg-med-bg text-med-fg",
    zOffset: 100,
    Icon: Clock,
  },
  low: {
    label: "Low",
    letter: "L",
    shapeName: "Circle",
    fillHex: THEME_COLORS.urgencyLowFg,
    textHex: THEME_COLORS.textOnBrand,
    ringHex: THEME_COLORS.urgencyLowEdge,
    badgeClass: "border-low-edge bg-low-bg text-low-fg",
    zOffset: 0,
    Icon: Info,
  },
};

export interface LeafletAdapter {
  map: (
    el: HTMLElement,
    options?: L.MapOptions
  ) => {
    setView: (
      center: [number, number],
      zoom: number,
      options?: L.ZoomPanOptions
    ) => unknown;
    fitBounds: (
      bounds: L.LatLngBoundsExpression,
      options?: L.FitBoundsOptions
    ) => unknown;
    on: (type: "click", fn: (ev: L.LeafletMouseEvent) => void) => unknown;
    remove: () => void;
  };
  tileLayer: (
    urlTemplate: string,
    options?: L.TileLayerOptions
  ) => {
    on: (type: "tileerror" | "tileload", fn: () => void) => unknown;
    addTo: (map: unknown) => unknown;
  };
  layerGroup: () => {
    addTo: (map: unknown) => unknown;
    clearLayers: () => void;
  };
  divIcon: (options: L.DivIconOptions) => L.DivIcon;
  marker: (
    latlng: [number, number],
    options?: L.MarkerOptions
  ) => {
    bindPopup: (content: HTMLElement) => unknown;
    addTo: (layer: unknown) => unknown;
  };
  latLngBounds: (coords: [number, number][]) => {
    isValid: () => boolean;
  };
}

const SVG_NS = "http://www.w3.org/2000/svg";

function buildLegendShapeSvg(urgency: Urgency): {
  viewBox: string;
  shapeEl: "polygon" | "rect" | "circle";
} {
  if (urgency === "critical") {
    return { viewBox: "0 0 36 36", shapeEl: "polygon" };
  }
  if (urgency === "high") {
    return { viewBox: "0 0 36 36", shapeEl: "polygon" };
  }
  if (urgency === "medium") {
    return { viewBox: "0 0 36 36", shapeEl: "rect" };
  }
  return { viewBox: "0 0 36 36", shapeEl: "circle" };
}

/**
 * Builds a bundled inline-SVG marker element (no image paths or innerHTML)
 * with white outer outline for legibility against light OSM tiles.
 */
export function createUrgencyMarkerElement(
  marker: Pick<MappedIncidentMarker, "urgency" | "location" | "precisionLabel">
): HTMLElement {
  const visual = URGENCY_VISUALS[marker.urgency];
  const wrapper = document.createElement("div");
  wrapper.className = "flex items-center justify-center";
  const accessibleName = `${visual.label} urgency: ${marker.location} (${marker.precisionLabel})`;
  wrapper.setAttribute("aria-label", accessibleName);
  wrapper.setAttribute("data-urgency", marker.urgency);

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "36");
  svg.setAttribute("height", "36");
  svg.setAttribute("viewBox", "0 0 36 36");
  svg.setAttribute("aria-hidden", "true");

  if (marker.urgency === "critical") {
    const halo = document.createElementNS(SVG_NS, "polygon");
    halo.setAttribute(
      "points",
      "11,2 25,2 34,11 34,25 25,34 11,34 2,25 2,11"
    );
    halo.setAttribute("fill", "none");
    halo.setAttribute("stroke", visual.ringHex);
    halo.setAttribute("stroke-width", "2.5");
    svg.appendChild(halo);

    const oct = document.createElementNS(SVG_NS, "polygon");
    oct.setAttribute(
      "points",
      "12,5 24,5 31,12 31,24 24,31 12,31 5,24 5,12"
    );
    oct.setAttribute("fill", visual.fillHex);
    oct.setAttribute("stroke", "#FFFFFF");
    oct.setAttribute("stroke-width", "2.2");
    svg.appendChild(oct);
  } else if (marker.urgency === "high") {
    const tri = document.createElementNS(SVG_NS, "polygon");
    tri.setAttribute("points", "18,3 33,31 3,31");
    tri.setAttribute("fill", visual.fillHex);
    tri.setAttribute("stroke", "#FFFFFF");
    tri.setAttribute("stroke-width", "2.2");
    svg.appendChild(tri);
  } else if (marker.urgency === "medium") {
    const sq = document.createElementNS(SVG_NS, "rect");
    sq.setAttribute("x", "5");
    sq.setAttribute("y", "5");
    sq.setAttribute("width", "26");
    sq.setAttribute("height", "26");
    sq.setAttribute("rx", "4");
    sq.setAttribute("fill", visual.fillHex);
    sq.setAttribute("stroke", "#FFFFFF");
    sq.setAttribute("stroke-width", "2.2");
    svg.appendChild(sq);
  } else {
    const circ = document.createElementNS(SVG_NS, "circle");
    circ.setAttribute("cx", "18");
    circ.setAttribute("cy", "18");
    circ.setAttribute("r", "13");
    circ.setAttribute("fill", visual.fillHex);
    circ.setAttribute("stroke", "#FFFFFF");
    circ.setAttribute("stroke-width", "2.2");
    svg.appendChild(circ);
  }

  const label = document.createElementNS(SVG_NS, "text");
  label.setAttribute("x", "18");
  label.setAttribute("y", marker.urgency === "high" ? "26" : "22");
  label.setAttribute("text-anchor", "middle");
  label.setAttribute("font-size", "13");
  label.setAttribute("font-weight", "700");
  label.setAttribute("font-family", "ui-sans-serif, system-ui, sans-serif");
  label.setAttribute("fill", visual.textHex);
  label.textContent = visual.letter;
  svg.appendChild(label);

  wrapper.appendChild(svg);
  return wrapper;
}

/**
 * Builds Leaflet popup content strictly using safe DOM APIs and `.textContent`
 * (never innerHTML / HTML template concatenation).
 */
export function createIncidentPopupElement(
  marker: MappedIncidentMarker,
  actions: {
    onGoToCard: (reportId: string) => void;
    onRemovePin?: (reportId: string) => void;
  }
): HTMLElement {
  const visual = URGENCY_VISUALS[marker.urgency];
  const container = document.createElement("div");
  container.className = "space-y-1.5 text-xs text-ink min-w-[210px]";

  const headerRow = document.createElement("div");
  headerRow.className = "flex flex-wrap items-center gap-1.5 font-bold";

  const urgencySpan = document.createElement("span");
  urgencySpan.textContent = `${visual.label} (${visual.letter})`;
  headerRow.appendChild(urgencySpan);

  const precisionSpan = document.createElement("span");
  precisionSpan.className = "font-medium text-ink-secondary";
  precisionSpan.textContent = `· ${marker.precisionLabel}`;
  headerRow.appendChild(precisionSpan);

  if (marker.isSimulated) {
    const simSpan = document.createElement("span");
    simSpan.className =
      "rounded-full border border-dashed border-sim-edge bg-sim-bg px-2 py-0.5 text-[10px] font-semibold text-sim-fg";
    simSpan.textContent = "Simulated";
    headerRow.appendChild(simSpan);
  }

  container.appendChild(headerRow);

  const locationP = document.createElement("p");
  locationP.className = "font-bold text-ink break-words";
  locationP.textContent = marker.location;
  container.appendChild(locationP);

  const reasonP = document.createElement("p");
  reasonP.className = "text-ink-secondary break-words";
  reasonP.textContent = marker.reason;
  container.appendChild(reasonP);

  const detailsList = document.createElement("ul");
  detailsList.className = "space-y-0.5 text-ink-secondary";

  const liPeople = document.createElement("li");
  liPeople.textContent = `People: ${marker.peopleCount !== null ? String(marker.peopleCount) : "Unknown"}`;
  detailsList.appendChild(liPeople);

  const liResources = document.createElement("li");
  liResources.textContent = `Resources: ${marker.resourcesNeeded.length > 0 ? marker.resourcesNeeded.join(", ") : "None stated"}`;
  detailsList.appendChild(liResources);

  const liSource = document.createElement("li");
  liSource.textContent = `Source: ${marker.sourceLabel}`;
  detailsList.appendChild(liSource);

  container.appendChild(detailsList);

  const actionsRow = document.createElement("div");
  actionsRow.className = "flex flex-wrap items-center gap-2 pt-1";

  const goBtn = document.createElement("button");
  goBtn.type = "button";
  goBtn.textContent = "Go to card";
  goBtn.className = "btn-primary px-3 py-1.5 text-xs";
  goBtn.addEventListener("click", () => {
    actions.onGoToCard(marker.id);
  });
  actionsRow.appendChild(goBtn);

  if (marker.coordinateSource === "operator_pin" && actions.onRemovePin) {
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.textContent = "Remove map pin";
    removeBtn.className = "btn-secondary px-3 py-1.5 text-xs";
    removeBtn.addEventListener("click", () => {
      actions.onRemovePin?.(marker.id);
    });
    actionsRow.appendChild(removeBtn);
  }

  container.appendChild(actionsRow);
  return container;
}

export interface VerifiedIncidentMapProps {
  /** Strictly output of `getVerifiedLocations()` from the store. */
  verifiedLocations?: VerifiedLocationRecord[];
  totalActiveCount?: number;
  leafletApi?: LeafletAdapter;
}

export function VerifiedIncidentMap({
  verifiedLocations: verifiedLocationsProp,
  totalActiveCount: totalActiveCountProp,
  leafletApi,
}: VerifiedIncidentMapProps) {
  const {
    reports,
    verifiedLocations: contextVerifiedLocations,
    pinningReportId,
    startPinOnMap,
    cancelPinOnMap,
    pinReportLocationById,
    removeReportPinById,
    focusReportCardById,
  } = useReports();

  const resolvedVerifiedLocations =
    verifiedLocationsProp ?? contextVerifiedLocations;

  const computedActiveCount = useMemo(() => {
    if (totalActiveCountProp !== undefined) {
      return totalActiveCountProp;
    }
    return reports.filter(
      (r) => r.verification_status !== "rejected" && r.error === null
    ).length;
  }, [reports, totalActiveCountProp]);

  const mapModel = useMemo(
    () => buildVerifiedMapModel(resolvedVerifiedLocations, computedActiveCount),
    [resolvedVerifiedLocations, computedActiveCount]
  );

  const pinningReport = useMemo(() => {
    if (!pinningReportId) return null;
    return reports.find((r) => r.id === pinningReportId) ?? null;
  }, [pinningReportId, reports]);

  const pinningReportLabel = useMemo(() => {
    if (!pinningReport) return null;
    const eff = getEffectiveFields(pinningReport);
    return eff?.location ?? pinningReport.maskedText.slice(0, 48);
  }, [pinningReport]);

  const [tileError, setTileError] = useState(false);
  const [pinValidationError, setPinValidationError] = useState<string | null>(
    null
  );
  const [mapAnnouncement, setMapAnnouncement] = useState("");

  const headingId = useId();
  const instructionsId = useId();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<ReturnType<LeafletAdapter["map"]> | null>(null);
  const markersLayerRef = useRef<ReturnType<
    LeafletAdapter["layerGroup"]
  > | null>(null);

  const clickHandlerRef = useRef<(lat: number, lng: number) => void>(() => {});
  const goToCardRef = useRef<(reportId: string) => void>(focusReportCardById);
  const removePinRef = useRef<(reportId: string) => void>(removeReportPinById);

  useEffect(() => {
    goToCardRef.current = focusReportCardById;
  }, [focusReportCardById]);

  useEffect(() => {
    removePinRef.current = (id: string) => {
      removeReportPinById(id);
      setPinValidationError(null);
      setMapAnnouncement("Manual map pin removed.");
    };
  }, [removeReportPinById]);

  useEffect(() => {
    clickHandlerRef.current = (lat: number, lng: number) => {
      if (!pinningReportId) {
        return;
      }
      const res = pinReportLocationById(pinningReportId, { lat, lng });
      if (!res.ok) {
        setPinValidationError(res.error);
        setMapAnnouncement(`Pin placement rejected: ${res.error}`);
      } else {
        setPinValidationError(null);
        setMapAnnouncement(
          `Manual pin placed at ${lat.toFixed(4)}, ${lng.toFixed(4)}.`
        );
      }
    };
  }, [pinningReportId, pinReportLocationById]);

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapInstanceRef.current) {
      return;
    }

    const adapter: LeafletAdapter =
      leafletApi ?? (L as unknown as LeafletAdapter);
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const map = adapter.map(el, {
      center: [DEFAULT_KOLKATA_MAP_VIEW.lat, DEFAULT_KOLKATA_MAP_VIEW.lng],
      zoom: DEFAULT_KOLKATA_MAP_VIEW.zoom,
      fadeAnimation: !reducedMotion,
      zoomAnimation: !reducedMotion,
      markerZoomAnimation: !reducedMotion,
    });

    const tileLayer = adapter.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 18,
    });
    tileLayer.on("tileerror", () => {
      setTileError(true);
    });
    tileLayer.on("tileload", () => {
      setTileError(false);
    });
    tileLayer.addTo(map);

    const markersLayer = adapter.layerGroup();
    markersLayer.addTo(map);

    map.on("click", (ev) => {
      clickHandlerRef.current(ev.latlng.lat, ev.latlng.lng);
    });

    mapInstanceRef.current = map;
    markersLayerRef.current = markersLayer;

    return () => {
      markersLayer.clearLayers();
      map.remove();
      mapInstanceRef.current = null;
      markersLayerRef.current = null;
    };
  }, [leafletApi]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const markersLayer = markersLayerRef.current;
    if (!map || !markersLayer) {
      return;
    }

    const adapter: LeafletAdapter =
      leafletApi ?? (L as unknown as LeafletAdapter);
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    markersLayer.clearLayers();

    const coords: [number, number][] = [];
    for (const item of mapModel.mappedMarkers) {
      const iconEl = createUrgencyMarkerElement(item);
      const icon = adapter.divIcon({
        html: iconEl,
        className: "crisissense-div-icon",
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        popupAnchor: [0, -18],
      });

      const popupEl = createIncidentPopupElement(item, {
        onGoToCard: (id) => goToCardRef.current(id),
        onRemovePin:
          item.coordinateSource === "operator_pin"
            ? (id) => removePinRef.current(id)
            : undefined,
      });

      const titleText = `${URGENCY_VISUALS[item.urgency].label} priority: ${item.location} (${item.precisionLabel})`;
      const marker = adapter.marker([item.lat, item.lng], {
        icon,
        title: titleText,
        alt: titleText,
        zIndexOffset: URGENCY_VISUALS[item.urgency].zOffset,
      });
      marker.bindPopup(popupEl);
      marker.addTo(markersLayer);
      coords.push([item.lat, item.lng]);
    }

    if (coords.length === 0) {
      map.setView(
        [DEFAULT_KOLKATA_MAP_VIEW.lat, DEFAULT_KOLKATA_MAP_VIEW.lng],
        DEFAULT_KOLKATA_MAP_VIEW.zoom,
        { animate: false }
      );
    } else if (coords.length === 1) {
      map.setView(coords[0]!, 13, { animate: !reducedMotion });
    } else {
      const bounds = adapter.latLngBounds(coords);
      if (bounds.isValid()) {
        map.fitBounds(bounds as L.LatLngBoundsExpression, {
          padding: [40, 40],
          maxZoom: 13,
          animate: !reducedMotion,
        });
      }
    }
  }, [leafletApi, mapModel.mappedMarkers]);

  return (
    <section
      aria-labelledby={headingId}
      className="card-surface min-w-0 space-y-4 p-4 text-ink sm:p-5"
    >
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {mapAnnouncement}
      </div>

      {/* Header & Verified Counter */}
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={headingId} className="text-xl font-bold text-ink">
            Verified Incidents Map
          </h2>
          <p id={instructionsId} className="text-xs text-ink-secondary">
            Plots ONLY operator-verified locations using the local gazetteer
            (approximate area centres) or manual operator pins. No external
            geocoding is used. Use the accessible list below for full keyboard
            navigation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-ver-edge bg-ver-bg px-3 py-1 font-bold text-ver-fg">
            {mapModel.verifiedCount} verified of {mapModel.totalActiveCount}{" "}
            total reports
          </span>
          <span className="rounded-full border border-line bg-secondary px-3 py-1 font-semibold text-ink-secondary">
            {mapModel.mappedMarkers.length} mapped ·{" "}
            {mapModel.unmappedReports.length} unmapped
          </span>
        </div>
      </div>

      {/* Active Pin Placement Banner */}
      {pinningReport && pinningReportLabel && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-high-edge bg-tint px-3.5 py-2.5 text-xs text-brand-hover"
        >
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-brand-hover" aria-hidden="true" />
            <span>
              <strong>Pin placement active:</strong> click anywhere in India on
              the map to set manual coordinates for{" "}
              <strong>{pinningReportLabel}</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelPinOnMap();
              setPinValidationError(null);
            }}
            className="btn-secondary px-3 py-1.5 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel pin placement
          </button>
        </div>
      )}

      {/* Outside India / Coordinate Validation Alert */}
      {pinValidationError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-control border border-crit-edge bg-crit-bg px-3.5 py-2.5 text-xs font-semibold text-crit-fg"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-crit-fg"
              aria-hidden="true"
            />
            <span>{pinValidationError}</span>
          </div>
          <button
            type="button"
            onClick={() => setPinValidationError(null)}
            aria-label="Dismiss pin coordinate error"
            className="focus-ring inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control-sm p-1 text-crit-fg hover:bg-surface/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Tile Load Failure Notice */}
      {tileError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-control border border-brand bg-alert-fallback px-3.5 py-2.5 text-xs font-semibold text-brand-hover"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-brand"
            aria-hidden="true"
          />
          <span>
            Map background tiles failed to load (offline or blocked). You can
            still inspect all verified locations and use Pin on map / Go to card
            actions below.
          </span>
        </div>
      )}

      {/* Empty State Notice */}
      {mapModel.verifiedCount === 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-control border border-dashed border-line-input bg-page px-4 py-3 text-xs font-medium text-ink-secondary sm:text-sm">
          <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" fill="none" aria-hidden="true">
            <path
              d="M16 4C11.03 4 7 8.03 7 13c0 6.5 9 15 9 15s9-8.5 9-15c0-4.97-4.03-9-9-9Z"
              fill="var(--bg-tint-orange)"
              stroke="var(--brand-primary)"
              strokeWidth="2"
            />
            <circle cx="16" cy="13" r="3" fill="var(--brand-primary)" />
          </svg>
          <span>
            No verified locations yet. Confirm or edit a report to see it here.
          </span>
        </div>
      ) : (
        mapModel.mappedMarkers.length === 0 && (
          <div className="rounded-control border border-dashed border-high-edge bg-high-bg/70 px-4 py-3 text-xs font-medium text-high-fg sm:text-sm">
            Verified locations exist, but none matched the local gazetteer. Use
            Pin on map in the unmapped list below to place coordinates manually.
          </div>
        )
      )}

      {/* Leaflet Interactive Map Canvas */}
      <div className="relative z-0 overflow-hidden rounded-card border border-line bg-secondary">
        <div
          ref={mapContainerRef}
          role="region"
          aria-label="Map of operator-verified incidents in Kolkata and West Bengal"
          aria-describedby={instructionsId}
          className="h-[360px] w-full sm:h-[420px]"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-secondary px-3 py-1.5 text-[11px] font-medium text-ink-secondary">
          <span>
            Precision: Approximate location (gazetteer centre, no radius circle)
            or Operator pin
          </span>
          <span>{OSM_ATTRIBUTION}</span>
        </div>
      </div>

      {/* Accessible Legend (Shape + Letter + Label) */}
      <div
        aria-label="Map urgency legend"
        className="flex flex-wrap items-center gap-3 rounded-control border border-line bg-page px-3.5 py-2.5 text-xs"
      >
        <span className="font-bold text-ink-secondary">Legend:</span>
        {(["critical", "high", "medium", "low"] as const).map((tier) => {
          const v = URGENCY_VISUALS[tier];
          const meta = buildLegendShapeSvg(tier);
          return (
            <span
              key={tier}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold ${v.badgeClass}`}
            >
              <span aria-hidden="true" className="font-mono font-bold">
                [{v.letter}]
              </span>
              <span>
                {v.label} (
                {meta.shapeEl === "rect"
                  ? "Square"
                  : tier === "critical"
                    ? "Octagon"
                    : tier === "high"
                      ? "Triangle"
                      : "Circle"}
                )
              </span>
            </span>
          );
        })}
      </div>

      {/* Keyboard-Accessible Plotted List */}
      <section aria-labelledby="plotted-list-heading" className="space-y-2.5">
        <h3 id="plotted-list-heading" className="text-sm font-bold text-ink">
          Plotted verified locations ({mapModel.mappedMarkers.length})
        </h3>

        {mapModel.mappedMarkers.length === 0 ? (
          <p className="text-xs font-medium text-ink-muted">
            No markers plotted on the map yet.
          </p>
        ) : (
          <ol className="space-y-2.5">
            {mapModel.mappedMarkers.map((marker) => {
              const visual = URGENCY_VISUALS[marker.urgency];
              const UrgencyIcon = visual.Icon;
              return (
                <li
                  key={marker.id}
                  className="rounded-control border border-line bg-page p-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${visual.badgeClass}`}
                        >
                          <UrgencyIcon
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>
                            {visual.label} ({visual.letter})
                          </span>
                        </span>
                        <span className="font-bold text-ink">
                          {marker.location}
                        </span>
                        <span className="rounded-control-sm border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                          {marker.precisionLabel}
                        </span>
                        {marker.isSimulated && (
                          <span className="rounded-full border border-dashed border-sim-edge bg-sim-bg px-2 py-0.5 text-[11px] font-semibold text-sim-fg">
                            Simulated
                          </span>
                        )}
                      </div>

                      <p className="break-words text-ink">{marker.reason}</p>

                      <p className="text-ink-secondary">
                        <span>
                          People:{" "}
                          <strong className="text-ink">
                            {marker.peopleCount !== null
                              ? marker.peopleCount
                              : "Unknown"}
                          </strong>
                        </span>{" "}
                        ·{" "}
                        <span>
                          Resources:{" "}
                          <strong className="text-ink">
                            {marker.resourcesNeeded.length > 0
                              ? marker.resourcesNeeded.join(", ")
                              : "None stated"}
                          </strong>
                        </span>{" "}
                        ·{" "}
                        <span>
                          Source:{" "}
                          <strong className="text-ink">
                            {marker.sourceLabel}
                          </strong>
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => focusReportCardById(marker.id)}
                        className="btn-primary px-3 py-1.5 text-xs"
                      >
                        Go to card
                      </button>

                      <button
                        type="button"
                        onClick={() => startPinOnMap(marker.id)}
                        className="btn-secondary px-3 py-1.5 text-xs"
                      >
                        <MapPin className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                        {marker.coordinateSource === "operator_pin"
                          ? "Move pin"
                          : "Pin on map"}
                      </button>

                      {marker.coordinateSource === "operator_pin" && (
                        <button
                          type="button"
                          onClick={() => {
                            removeReportPinById(marker.id);
                            setMapAnnouncement("Manual map pin removed.");
                          }}
                          className="btn-secondary px-3 py-1.5 text-xs"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove pin
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* Verified But Not Mapped Section */}
      <section
        aria-labelledby="unmapped-list-heading"
        className="space-y-2.5 border-t border-line pt-3"
      >
        <h3 id="unmapped-list-heading" className="text-sm font-bold text-ink">
          Verified but not mapped ({mapModel.unmappedReports.length})
        </h3>

        {mapModel.unmappedReports.length === 0 ? (
          <p className="text-xs font-medium text-ink-muted">
            All verified reports with known locations are currently plotted.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {mapModel.unmappedReports.map((item) => {
              const visual = URGENCY_VISUALS[item.urgency];
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-high-edge bg-high-bg/50 p-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full border px-2 py-0.5 font-semibold ${visual.badgeClass}`}
                      >
                        {visual.label} ({visual.letter})
                      </span>
                      <span className="font-bold text-ink">
                        {item.location}
                      </span>
                      {item.isSimulated && (
                        <span className="rounded-full border border-dashed border-sim-edge bg-sim-bg px-2 py-0.5 text-[11px] font-semibold text-sim-fg">
                          Simulated
                        </span>
                      )}
                    </div>
                    <p className="font-medium text-high-fg">
                      {item.unmappedReason}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startPinOnMap(item.id)}
                      className="btn-primary px-3 py-1.5 text-xs"
                    >
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      Pin on map
                    </button>
                    <button
                      type="button"
                      onClick={() => focusReportCardById(item.id)}
                      className="btn-secondary px-3 py-1.5 text-xs"
                    >
                      Go to card
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
