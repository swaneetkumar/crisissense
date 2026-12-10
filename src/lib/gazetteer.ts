import { z } from "zod";
import rawPlaces from "@/data/places.json";
import { levenshteinSimilarity } from "@/lib/grounding";
import {
  getDistinctiveLocationTokens,
  hasConflictingLandmarkNumber,
  normalizeLocation,
} from "@/lib/normalize";
import {
  getEffectiveFields,
  OperatorPinSchema,
  type StoredReport,
} from "@/lib/store";
import type { Resource, Urgency } from "@/schemas/common";

export const GazetteerPlaceSchema = z
  .object({
    name: z.string().min(1),
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    approximate: z.literal(true),
  })
  .strict();

export type GazetteerPlace = z.infer<typeof GazetteerPlaceSchema>;

export const GAZETTEER_PLACES: readonly GazetteerPlace[] = z
  .array(GazetteerPlaceSchema)
  .parse(rawPlaces);

export const DEFAULT_KOLKATA_MAP_VIEW = {
  lat: 22.45,
  lng: 88.35,
  zoom: 10,
} as const;

export const GAZETTEER_FUZZY_TOKEN_MIN = 0.8;

const URGENCY_RANK: Record<Urgency, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export interface VerifiedLocationRecord {
  report: StoredReport;
  location: string;
  urgency: Urgency;
}

export type GazetteerMatchResult =
  | {
      matched: true;
      place: GazetteerPlace;
      reason: null;
    }
  | {
      matched: false;
      place: null;
      reason: string;
    };

function isCodeOrNumberToken(token: string): boolean {
  return /\d/.test(token);
}

function tokensShareAny(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  return b.some((tok) => setA.has(tok));
}

function tokenMatchesFuzzyOrExact(
  placeTok: string,
  inputTokens: readonly string[]
): { matched: boolean; exact: boolean } {
  if (inputTokens.includes(placeTok)) {
    return { matched: true, exact: true };
  }
  if (placeTok.length < 4) {
    return { matched: false, exact: false };
  }
  for (const inTok of inputTokens) {
    if (inTok.length < 4) {
      continue;
    }
    if (levenshteinSimilarity(placeTok, inTok) >= GAZETTEER_FUZZY_TOKEN_MIN) {
      return { matched: true, exact: false };
    }
  }
  return { matched: false, exact: false };
}

/**
 * Matches a verified location string against the local approximate gazetteer
 * using normalized distinctive tokens. Generic-only words ("station", "more")
 * and multi-place ambiguities never match.
 */
export function matchLocationToGazetteer(
  location: string | null | undefined,
  places: readonly GazetteerPlace[] = GAZETTEER_PLACES
): GazetteerMatchResult {
  const inputNorm = normalizeLocation(location);
  const inputDist = getDistinctiveLocationTokens(location);

  if (!inputNorm || inputDist.length === 0) {
    return {
      matched: false,
      place: null,
      reason: "No matching place in the local gazetteer",
    };
  }

  const inputTokens = inputNorm.split(" ").filter(Boolean);
  const inputTokenSet = new Set(inputTokens);

  interface ScoredCandidate {
    place: GazetteerPlace;
    placeDist: string[];
    tier: number;
    exactTotalTokens: number;
    distCount: number;
    placeTokenCount: number;
  }

  const candidates: ScoredCandidate[] = [];

  for (const place of places) {
    if (hasConflictingLandmarkNumber(location, place.name)) {
      continue;
    }

    const placeNorm = normalizeLocation(place.name);
    const placeTokens = placeNorm.split(" ").filter(Boolean);
    const placeDist = getDistinctiveLocationTokens(place.name);
    if (!placeNorm || placeDist.length === 0) {
      continue;
    }

    // Specific numeric/code sub-areas (e.g. "Sector 5", "8B") must not match
    // queries that lack those specific sub-area codes.
    const requiredCodes = placeTokens.filter(isCodeOrNumberToken);
    if (requiredCodes.some((codeTok) => !inputTokenSet.has(codeTok))) {
      continue;
    }

    let allDistMatch = true;
    let allDistExact = true;

    for (const pDist of placeDist) {
      const check = tokenMatchesFuzzyOrExact(pDist, inputDist);
      if (!check.matched) {
        allDistMatch = false;
        break;
      }
      if (!check.exact) {
        allDistExact = false;
      }
    }

    if (!allDistMatch) {
      continue;
    }

    const exactTotalTokens = placeTokens.filter((tok) =>
      inputTokenSet.has(tok)
    ).length;
    const allPlaceTokensPresent = exactTotalTokens === placeTokens.length;

    let tier = 1;
    if (placeNorm === inputNorm) {
      tier = 4;
    } else if (allPlaceTokensPresent && allDistExact) {
      tier = 3;
    } else if (allDistExact) {
      tier = 2;
    }

    candidates.push({
      place,
      placeDist,
      tier,
      exactTotalTokens,
      distCount: placeDist.length,
      placeTokenCount: placeTokens.length,
    });
  }

  if (candidates.length === 0) {
    return {
      matched: false,
      place: null,
      reason: "No matching place in the local gazetteer",
    };
  }

  candidates.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.exactTotalTokens !== a.exactTotalTokens) {
      return b.exactTotalTokens - a.exactTotalTokens;
    }
    if (b.distCount !== a.distCount) return b.distCount - a.distCount;
    return a.placeTokenCount - b.placeTokenCount;
  });

  const best = candidates[0]!;

  // If the same string matches an unrelated area cleanly (disjoint distinctive
  // tokens), treat the location as ambiguous and do not guess.
  const hasDisjointConflict = candidates.slice(1).some((other) => {
    if (tokensShareAny(best.placeDist, other.placeDist)) {
      return false;
    }
    // Any other disjoint candidate in the same or adjacent exact tier marks ambiguity.
    return other.tier >= 2 || other.tier === best.tier;
  });

  if (hasDisjointConflict) {
    return {
      matched: false,
      place: null,
      reason: "Ambiguous location matched multiple places in the local gazetteer",
    };
  }

  return {
    matched: true,
    place: best.place,
    reason: null,
  };
}

/**
 * Runtime data-layer invariant guard ensuring VerifiedIncidentMap only ever
 * receives verified, non-rejected, non-null-location items produced by
 * `getVerifiedLocations()`.
 */
export function assertVerifiedLocationsOnly(
  items: readonly VerifiedLocationRecord[]
): void {
  for (const item of items) {
    const { report, location } = item;
    if (report.error !== null) {
      throw new Error(
        `Map data invariant violation: failed report "${report.id}" cannot be passed to the map.`
      );
    }
    if (
      report.verification_status !== "confirmed" &&
      report.verification_status !== "edited"
    ) {
      throw new Error(
        `Map data invariant violation: unverified/rejected report "${report.id}" (status=${report.verification_status}) cannot be passed to the map.`
      );
    }
    if (typeof location !== "string" || !location.trim()) {
      throw new Error(
        `Map data invariant violation: report "${report.id}" has null or empty location.`
      );
    }
  }
}

export interface MappedIncidentMarker {
  id: string;
  report: StoredReport;
  urgency: Urgency;
  location: string;
  reason: string;
  peopleCount: number | null;
  resourcesNeeded: Resource[];
  sourceLabel: "Gemini" | "Rule-based fallback";
  isSimulated: boolean;
  lat: number;
  lng: number;
  coordinateSource: "operator_pin" | "gazetteer";
  precisionLabel: "Operator pin" | "Approximate location";
  matchedPlaceName: string | null;
  priorityScore: number;
  receivedAt: string;
}

export interface UnmappedVerifiedReport {
  id: string;
  report: StoredReport;
  urgency: Urgency;
  location: string;
  reason: string;
  unmappedReason: string;
  isSimulated: boolean;
  priorityScore: number;
  receivedAt: string;
}

export interface VerifiedMapModel {
  mappedMarkers: MappedIncidentMarker[];
  unmappedReports: UnmappedVerifiedReport[];
  verifiedCount: number;
  totalActiveCount: number;
}

function compareByUrgencyThenPriority<
  T extends { urgency: Urgency; priorityScore: number; receivedAt: string },
>(a: T, b: T): number {
  const rankDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
  if (rankDiff !== 0) return rankDiff;
  if (b.priorityScore !== a.priorityScore) {
    return b.priorityScore - a.priorityScore;
  }
  return (
    new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime()
  );
}

/**
 * Transforms strictly validated `getVerifiedLocations()` items into plotted
 * markers (gazetteer or manual operator pin) and "Verified but not mapped"
 * items without ever calling an external geocoder.
 */
export function buildVerifiedMapModel(
  verifiedItems: readonly VerifiedLocationRecord[],
  totalActiveCount: number,
  places: readonly GazetteerPlace[] = GAZETTEER_PLACES
): VerifiedMapModel {
  assertVerifiedLocationsOnly(verifiedItems);

  const mappedMarkers: MappedIncidentMarker[] = [];
  const unmappedReports: UnmappedVerifiedReport[] = [];

  for (const item of verifiedItems) {
    const { report, location, urgency } = item;
    const effective = getEffectiveFields(report);
    if (!effective) {
      continue;
    }

    const priorityScore = report.prioritization?.priority_score ?? 0;
    const isSimulated = report.report_origin === "simulation";
    const sourceLabel: "Gemini" | "Rule-based fallback" =
      report.source === "fallback" ? "Rule-based fallback" : "Gemini";

    const rawPin = report.operator_overrides?.operator_pin;
    const parsedPin = rawPin ? OperatorPinSchema.safeParse(rawPin) : null;

    if (parsedPin?.success) {
      mappedMarkers.push({
        id: report.id,
        report,
        urgency,
        location,
        reason: effective.reason,
        peopleCount: effective.people_count,
        resourcesNeeded: effective.resources_needed,
        sourceLabel,
        isSimulated,
        lat: parsedPin.data.lat,
        lng: parsedPin.data.lng,
        coordinateSource: "operator_pin",
        precisionLabel: "Operator pin",
        matchedPlaceName: null,
        priorityScore,
        receivedAt: report.receivedAt,
      });
      continue;
    }

    const gazetteerMatch = matchLocationToGazetteer(location, places);
    if (gazetteerMatch.matched) {
      mappedMarkers.push({
        id: report.id,
        report,
        urgency,
        location,
        reason: effective.reason,
        peopleCount: effective.people_count,
        resourcesNeeded: effective.resources_needed,
        sourceLabel,
        isSimulated,
        lat: gazetteerMatch.place.lat,
        lng: gazetteerMatch.place.lng,
        coordinateSource: "gazetteer",
        precisionLabel: "Approximate location",
        matchedPlaceName: gazetteerMatch.place.name,
        priorityScore,
        receivedAt: report.receivedAt,
      });
    } else {
      unmappedReports.push({
        id: report.id,
        report,
        urgency,
        location,
        reason: effective.reason,
        unmappedReason: gazetteerMatch.reason,
        isSimulated,
        priorityScore,
        receivedAt: report.receivedAt,
      });
    }
  }

  mappedMarkers.sort(compareByUrgencyThenPriority);
  unmappedReports.sort(compareByUrgencyThenPriority);

  return {
    mappedMarkers,
    unmappedReports,
    verifiedCount: verifiedItems.length,
    totalActiveCount,
  };
}
