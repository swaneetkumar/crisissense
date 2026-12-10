import { levenshteinSimilarity, normalizeGroundingText } from "@/lib/grounding";
import {
  canAttemptMerge,
  getDistinctiveLocationTokens,
  hasConflictingLandmarkNumber,
  normalizeLocation,
} from "@/lib/normalize";
import type { Resource } from "@/schemas/common";

export const SIMILARITY_THRESHOLDS = {
  TEMPORAL_WINDOW_HOURS: 6,
  TEMPORAL_WINDOW_MS: 6 * 60 * 60 * 1000,
  LOCATION_MIN_SIMILARITY: 0.6,
  DISTINCTIVE_TOKEN_FUZZY_MIN: 0.8,
  DISTINCTIVE_COVERAGE_MIN: 0.75,
  DETERMINISTIC_MERGE_COMPOSITE_MIN: 0.85,
  DETERMINISTIC_MERGE_LOCATION_MIN: 0.8,
  GRAY_ZONE_COMPOSITE_MIN: 0.55,
  GEMINI_MERGE_CONFIDENCE_MIN: 0.75,
  WEIGHT_LOCATION: 0.55,
  WEIGHT_TEXT: 0.25,
  WEIGHT_COMPATIBILITY: 0.2,
} as const;

const MULTILINGUAL_STOPWORDS = new Set([
  // English
  "a",
  "an",
  "the",
  "is",
  "am",
  "are",
  "was",
  "were",
  "be",
  "been",
  "in",
  "on",
  "at",
  "to",
  "for",
  "of",
  "and",
  "or",
  "but",
  "with",
  "from",
  "by",
  "near",
  "opposite",
  "we",
  "us",
  "our",
  "me",
  "my",
  "you",
  "your",
  "this",
  "that",
  "it",
  "please",
  "pls",
  "call",
  // Redaction placeholders
  "redacted",
  "phone",
  "email",
  "id",
  // Romanized Hindi
  "hai",
  "hain",
  "hoon",
  "ho",
  "ka",
  "ki",
  "ke",
  "ko",
  "me",
  "mein",
  "pe",
  "par",
  "se",
  "ne",
  "bhi",
  "aur",
  "ya",
  "toh",
  "ab",
  "koi",
  "aao",
  "mere",
  "mera",
  "meri",
  "ham",
  "hum",
  "hua",
  "hui",
  "hue",
  "gaya",
  "gayi",
  "raha",
  "rahi",
  "paas",
  "bhai",
  // Romanized Bengali
  "amar",
  "amader",
  "te",
  "er",
  "kache",
  "niye",
  "jete",
  "parchi",
  "na",
  "nei",
  "ache",
  "kono",
  "keu",
]);

const FLOOD_RESCUE_TEXT_PATTERN =
  /\b(?:flood(?:ed|ing)?|water\s+rising|rising\s+water|paani|pani|jol|boat|naav|nao|nauka|nouka|drowning|doob|roof|chat|chhat)\b/i;

const MEDICAL_ACCIDENT_TEXT_PATTERN =
  /\b(?:ambulance|accident|collision|crash|heart\s*attack|stroke|bleeding|khoon|rokto|fracture|unconscious|behosh|oggan|medicine|dawai|oshudh|doctor)\b/i;

export interface PairCandidateLike {
  maskedText: string;
  receivedAt: string;
  location: string | null;
  people_count: number | null;
  injuries: boolean | null;
  resources_needed: readonly Resource[];
}

export interface CompatibilityResult {
  compatible: boolean;
  conflict: boolean;
  score: number;
  reason: string;
}

export type PairEvaluationRoute =
  | "blocked_no_location"
  | "outside_temporal_window"
  | "landmark_conflict"
  | "low_location_similarity"
  | "type_conflict_possible_duplicate"
  | "deterministic_merge"
  | "gray_zone"
  | "below_threshold";

export interface PairSimilarityEvaluation {
  route: PairEvaluationRoute;
  mergeBlockedReason: "NO_LOCATION_EVIDENCE" | null;
  distinctiveLocationMatch: boolean;
  locationSimilarity: number;
  textSimilarity: number;
  compatibilityScore: number;
  compositeScore: number;
  incidentTypeConflict: boolean;
  detailConflict: boolean;
  reason: string;
}

function areDistinctiveTokensFuzzyEqual(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.length >= 4 &&
    b.length >= 4 &&
    levenshteinSimilarity(a, b) >=
      SIMILARITY_THRESHOLDS.DISTINCTIVE_TOKEN_FUZZY_MIN
  );
}

/**
 * Ensures generic landmark words ("station", "more", "road", etc.) cannot
 * carry a merge on their own: both locations must share at least one matching
 * distinctive (non-generic) token and achieve sufficient fuzzy coverage over
 * their distinctive tokens.
 */
export function evaluateDistinctiveLocationMatch(
  locA: string | null | undefined,
  locB: string | null | undefined
): { matched: boolean; distinctiveSimilarity: number; reason: string } {
  const distA = getDistinctiveLocationTokens(locA);
  const distB = getDistinctiveLocationTokens(locB);

  if (distA.length === 0 || distB.length === 0) {
    return {
      matched: false,
      distinctiveSimilarity: 0,
      reason:
        "Locations contain no distinctive place token beyond generic landmark words.",
    };
  }

  let matchedA = 0;
  for (const tokA of distA) {
    if (distB.some((tokB) => areDistinctiveTokensFuzzyEqual(tokA, tokB))) {
      matchedA += 1;
    }
  }

  let matchedB = 0;
  for (const tokB of distB) {
    if (distA.some((tokA) => areDistinctiveTokensFuzzyEqual(tokA, tokB))) {
      matchedB += 1;
    }
  }

  const coverage = roundScore(
    (matchedA + matchedB) / (distA.length + distB.length)
  );
  const matched =
    matchedA > 0 &&
    matchedB > 0 &&
    coverage >= SIMILARITY_THRESHOLDS.DISTINCTIVE_COVERAGE_MIN;

  return {
    matched,
    distinctiveSimilarity: coverage,
    reason: matched
      ? "Distinctive place tokens matched across both locations."
      : "Locations share no matching distinctive place name.",
  };
}

export function computeTokenJaccard(
  tokensA: readonly string[],
  tokensB: readonly string[]
): number {
  if (tokensA.length === 0 && tokensB.length === 0) {
    return 0;
  }
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function computeLocationSimilarity(
  locA: string | null | undefined,
  locB: string | null | undefined
): number {
  const normA = normalizeLocation(locA);
  const normB = normalizeLocation(locB);
  if (!normA || !normB) {
    return 0;
  }
  if (normA === normB) {
    return 1;
  }
  const tokA = normA.split(" ").filter(Boolean);
  const tokB = normB.split(" ").filter(Boolean);
  const jaccard = computeTokenJaccard(tokA, tokB);
  const lev = levenshteinSimilarity(normA, normB);
  return Math.max(jaccard, lev);
}

export function computeTextContentJaccard(textA: string, textB: string): number {
  const tokenize = (raw: string): string[] => {
    const cleaned = normalizeGroundingText(
      raw.replace(/\[REDACTED_[A-Z_]+\]/g, " ")
    );
    if (!cleaned) {
      return [];
    }
    return cleaned
      .split(" ")
      .filter((tok) => tok.length > 0 && !MULTILINGUAL_STOPWORDS.has(tok));
  };

  return computeTokenJaccard(tokenize(textA), tokenize(textB));
}

function classifyIncidentDomain(item: PairCandidateLike): {
  isFlood: boolean;
  isMedical: boolean;
} {
  const hasBoat = item.resources_needed.includes("boat");
  const hasMedicalRes =
    item.resources_needed.includes("ambulance") ||
    item.resources_needed.includes("medical");
  const isFlood = hasBoat || FLOOD_RESCUE_TEXT_PATTERN.test(item.maskedText);
  const isMedical =
    hasMedicalRes || MEDICAL_ACCIDENT_TEXT_PATTERN.test(item.maskedText);
  return { isFlood, isMedical };
}

export function evaluateContextCompatibility(
  a: PairCandidateLike,
  b: PairCandidateLike,
  textSim = 0
): CompatibilityResult {
  if (
    (a.injuries === true && b.injuries === false) ||
    (a.injuries === false && b.injuries === true)
  ) {
    return {
      compatible: false,
      conflict: true,
      score: 0,
      reason: "Conflicting injury reports between the two messages.",
    };
  }

  if (
    a.people_count !== null &&
    b.people_count !== null &&
    a.people_count !== b.people_count
  ) {
    return {
      compatible: false,
      conflict: true,
      score: 0,
      reason: "Conflicting people counts across the two reports.",
    };
  }

  const domA = classifyIncidentDomain(a);
  const domB = classifyIncidentDomain(b);
  const pureMedicalVsPureFlood =
    (domA.isMedical && !domA.isFlood && domB.isFlood && !domB.isMedical) ||
    (domA.isFlood && !domA.isMedical && domB.isMedical && !domB.isFlood);

  if (pureMedicalVsPureFlood) {
    return {
      compatible: false,
      conflict: true,
      score: 0,
      reason:
        "Different emergency types (medical vs flood rescue) at a similar location.",
    };
  }

  const resA = a.resources_needed;
  const resB = b.resources_needed;
  const resOverlap =
    resA.length > 0 && resB.length > 0 ? computeTokenJaccard(resA, resB) : 0;

  if (resA.length > 0 && resB.length > 0 && resOverlap === 0) {
    return {
      compatible: false,
      conflict: true,
      score: 0,
      reason:
        "Conflicting emergency resources requested across the two reports.",
    };
  }

  const hasPositiveStructuredMatch =
    (resA.length > 0 && resB.length > 0 && resOverlap > 0) ||
    (a.injuries !== null && a.injuries === b.injuries) ||
    (a.people_count !== null && a.people_count === b.people_count);

  const hasAsymmetricDetails =
    (a.people_count !== null) !== (b.people_count !== null) ||
    (resA.length > 0) !== (resB.length > 0) ||
    (a.injuries !== null) !== (b.injuries !== null);

  if (hasAsymmetricDetails && !hasPositiveStructuredMatch && textSim < 0.15) {
    return {
      compatible: false,
      conflict: true,
      score: 0,
      reason:
        "Mismatched report details (people count / requested resources) with minimal content overlap.",
    };
  }

  let resourceCompat = 0.7;
  if (resA.length > 0 && resB.length > 0) {
    resourceCompat = resOverlap;
  } else if (resA.length > 0 || resB.length > 0) {
    resourceCompat = 0.55;
  }

  let injuryCompat = 0.8;
  if (a.injuries !== null && b.injuries !== null) {
    injuryCompat = a.injuries === b.injuries ? 1.0 : 0;
  } else if (a.injuries !== null || b.injuries !== null) {
    injuryCompat = 0.55;
  }

  let peopleCompat = 0.65;
  if (a.people_count !== null && b.people_count !== null) {
    peopleCompat = a.people_count === b.people_count ? 1.0 : 0;
  } else if (a.people_count !== null || b.people_count !== null) {
    peopleCompat = 0.35;
  }

  const score = Math.max(
    0,
    Math.min(
      1,
      Number(
        (0.45 * resourceCompat + 0.3 * injuryCompat + 0.25 * peopleCompat).toFixed(4)
      )
    )
  );

  return {
    compatible: true,
    conflict: false,
    score,
    reason: "Resources, counts, and injury context are compatible.",
  };
}

function roundScore(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

/**
 * Evaluates a pair of cleaned reports deterministically according to the
 * hard location gate, temporal window, landmark numbers, and decision bands.
 */
export function evaluatePairSimilarity(
  candidate: PairCandidateLike,
  existing: PairCandidateLike
): PairSimilarityEvaluation {
  const gate = canAttemptMerge(candidate.location, existing.location);
  if (!gate.allowed) {
    return {
      route: "blocked_no_location",
      mergeBlockedReason: "NO_LOCATION_EVIDENCE",
      distinctiveLocationMatch: false,
      locationSimilarity: 0,
      textSimilarity: 0,
      compatibilityScore: 0,
      compositeScore: 0,
      incidentTypeConflict: false,
      detailConflict: false,
      reason: "Blocked merge: missing or insufficient location evidence.",
    };
  }

  const tA = Date.parse(candidate.receivedAt);
  const tB = Date.parse(existing.receivedAt);
  if (
    !Number.isFinite(tA) ||
    !Number.isFinite(tB) ||
    Math.abs(tA - tB) > SIMILARITY_THRESHOLDS.TEMPORAL_WINDOW_MS
  ) {
    const locSim = roundScore(
      computeLocationSimilarity(candidate.location, existing.location)
    );
    return {
      route: "outside_temporal_window",
      mergeBlockedReason: null,
      distinctiveLocationMatch: false,
      locationSimilarity: locSim,
      textSimilarity: 0,
      compatibilityScore: 0,
      compositeScore: 0,
      incidentTypeConflict: false,
      detailConflict: false,
      reason: `Outside ${SIMILARITY_THRESHOLDS.TEMPORAL_WINDOW_HOURS}-hour merge window.`,
    };
  }

  if (hasConflictingLandmarkNumber(candidate.location, existing.location)) {
    return {
      route: "landmark_conflict",
      mergeBlockedReason: null,
      distinctiveLocationMatch: false,
      locationSimilarity: roundScore(
        computeLocationSimilarity(candidate.location, existing.location)
      ),
      textSimilarity: 0,
      compatibilityScore: 0,
      compositeScore: 0,
      incidentTypeConflict: false,
      detailConflict: false,
      reason: "Locations specify different numbers for the same landmark.",
    };
  }

  const distMatch = evaluateDistinctiveLocationMatch(
    candidate.location,
    existing.location
  );
  if (!distMatch.matched) {
    return {
      route: "low_location_similarity",
      mergeBlockedReason: null,
      distinctiveLocationMatch: false,
      locationSimilarity: distMatch.distinctiveSimilarity,
      textSimilarity: 0,
      compatibilityScore: 0,
      compositeScore: roundScore(
        SIMILARITY_THRESHOLDS.WEIGHT_LOCATION * distMatch.distinctiveSimilarity
      ),
      incidentTypeConflict: false,
      detailConflict: false,
      reason: distMatch.reason,
    };
  }

  const locationSim = roundScore(
    computeLocationSimilarity(candidate.location, existing.location)
  );
  if (locationSim < SIMILARITY_THRESHOLDS.LOCATION_MIN_SIMILARITY) {
    return {
      route: "low_location_similarity",
      mergeBlockedReason: null,
      distinctiveLocationMatch: false,
      locationSimilarity: locationSim,
      textSimilarity: 0,
      compatibilityScore: 0,
      compositeScore: roundScore(SIMILARITY_THRESHOLDS.WEIGHT_LOCATION * locationSim),
      incidentTypeConflict: false,
      detailConflict: false,
      reason: "Locations are not similar enough to merge.",
    };
  }

  const textSim = roundScore(
    computeTextContentJaccard(candidate.maskedText, existing.maskedText)
  );
  const compat = evaluateContextCompatibility(candidate, existing, textSim);

  const composite = roundScore(
    SIMILARITY_THRESHOLDS.WEIGHT_LOCATION * locationSim +
      SIMILARITY_THRESHOLDS.WEIGHT_TEXT * textSim +
      SIMILARITY_THRESHOLDS.WEIGHT_COMPATIBILITY * compat.score
  );

  if (compat.conflict) {
    return {
      route: "type_conflict_possible_duplicate",
      mergeBlockedReason: null,
      distinctiveLocationMatch: true,
      locationSimilarity: locationSim,
      textSimilarity: textSim,
      compatibilityScore: compat.score,
      compositeScore: composite,
      incidentTypeConflict: true,
      detailConflict: true,
      reason: compat.reason,
    };
  }

  if (
    composite >= SIMILARITY_THRESHOLDS.DETERMINISTIC_MERGE_COMPOSITE_MIN &&
    locationSim >= SIMILARITY_THRESHOLDS.DETERMINISTIC_MERGE_LOCATION_MIN
  ) {
    return {
      route: "deterministic_merge",
      mergeBlockedReason: null,
      distinctiveLocationMatch: true,
      locationSimilarity: locationSim,
      textSimilarity: textSim,
      compatibilityScore: compat.score,
      compositeScore: composite,
      incidentTypeConflict: false,
      detailConflict: false,
      reason: "High location and context match across reports.",
    };
  }

  if (
    composite >= SIMILARITY_THRESHOLDS.GRAY_ZONE_COMPOSITE_MIN &&
    locationSim >= SIMILARITY_THRESHOLDS.LOCATION_MIN_SIMILARITY
  ) {
    return {
      route: "gray_zone",
      mergeBlockedReason: null,
      distinctiveLocationMatch: true,
      locationSimilarity: locationSim,
      textSimilarity: textSim,
      compatibilityScore: compat.score,
      compositeScore: composite,
      incidentTypeConflict: false,
      detailConflict: false,
      reason: "Moderate similarity in gray zone; requires semantic check.",
    };
  }

  return {
    route: "below_threshold",
    mergeBlockedReason: null,
    distinctiveLocationMatch: true,
    locationSimilarity: locationSim,
    textSimilarity: textSim,
    compatibilityScore: compat.score,
    compositeScore: composite,
    incidentTypeConflict: false,
    detailConflict: false,
    reason: "Composite similarity below merge threshold.",
  };
}
