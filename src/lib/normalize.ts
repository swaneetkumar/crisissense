export const NULL_LOCATION_PLACEHOLDERS = new Set([
  "unknown",
  "n/a",
  "na",
  "none",
  "null",
]);

export const MIN_NORMALIZED_LOCATION_LENGTH = 3;

export const LOCATION_FILLER_WORDS = new Set([
  "near",
  "nearby",
  "at",
  "in",
  "on",
  "by",
  "opposite",
  "opp",
  "ke",
  "paas",
  "pas",
  "pass",
  "er",
  "kache",
  "kachhe",
  "pashe",
  "te",
  "pase",
  "me",
  "mein",
  "pe",
  "par",
  "elakay",
  "elakai",
  "beside",
  "behind",
]);

export const GENERIC_LANDMARK_TOKENS = new Set([
  "station",
  "more",
  "road",
  "bazar",
  "bazaar",
  "para",
  "crossing",
  "gate",
  "stop",
  "chowrasta",
  "mandir",
  "camp",
  "relief",
  "hospital",
  "school",
  "metro",
  "chowk",
  "port",
  "beach",
  "sea",
  "sector",
  "ward",
  "block",
  "phase",
  "lane",
  "street",
  "avenue",
  "bridge",
  "junction",
]);

const CANONICAL_LOCATION_WORDS: Record<string, string> = {
  sec: "sector",
  sector: "sector",
  stn: "station",
  station: "station",
  rd: "road",
  road: "road",
  chourasta: "chowrasta",
  chauraha: "chowrasta",
  chaurasta: "chowrasta",
  chowrasta: "chowrasta",
  more: "more",
};

const LANDMARK_WITH_NUMBER_KEYWORDS = new Set([
  "sector",
  "ward",
  "block",
  "phase",
  "gate",
  "platform",
  "road",
  "street",
  "lane",
  "avenue",
  "plot",
  "floor",
  "flat",
  "booth",
  "nh",
]);

export interface MergeGateResult {
  allowed: boolean;
  blockReason: "NO_LOCATION_EVIDENCE" | null;
}

function tokenizeCanonicalLocation(raw: string): string[] {
  const spacedPrefixes = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\b(sec|sector|ward|block|phase|gate|nh)(\d+)\b/gi, "$1 $2");

  const stripped = spacedPrefixes
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!stripped) {
    return [];
  }

  return stripped
    .split(" ")
    .filter(Boolean)
    .map((tok) => CANONICAL_LOCATION_WORDS[tok] ?? tok);
}

/**
 * Extracts ordered `(landmarkWord -> set of numbers)` mappings before token
 * sorting so distinct numeric sub-areas (e.g. "sector 5" vs "sector 3")
 * cannot be falsely merged.
 */
export function extractLandmarkNumbers(
  raw: string | null | undefined
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (typeof raw !== "string") {
    return result;
  }

  const tokens = tokenizeCanonicalLocation(raw);
  for (let i = 0; i < tokens.length - 1; i++) {
    const curr = tokens[i]!;
    const next = tokens[i + 1]!;
    if (LANDMARK_WITH_NUMBER_KEYWORDS.has(curr) && /^\d+$/.test(next)) {
      const existing = result.get(curr) ?? [];
      existing.push(next);
      result.set(curr, existing);
    }
  }
  return result;
}

/**
 * Returns true if two location strings assign conflicting numbers to the
 * same landmark word (e.g. "Salt Lake sector 5" vs "Salt Lake sector 3").
 */
export function hasConflictingLandmarkNumber(
  locA: string | null | undefined,
  locB: string | null | undefined
): boolean {
  const mapA = extractLandmarkNumbers(locA);
  const mapB = extractLandmarkNumbers(locB);

  for (const [landmark, numsA] of mapA.entries()) {
    const numsB = mapB.get(landmark);
    if (!numsB || numsB.length === 0) {
      continue;
    }
    const setA = new Set(numsA);
    const hasCommon = numsB.some((n) => setA.has(n));
    if (!hasCommon) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes a location string: lowercase, strip punctuation, collapse
 * whitespace, strip filler words, canonicalize common spellings, and sort
 * tokens so word-order variants ("sector 5 salt lake" == "salt lake sector 5")
 * normalize identically.
 */
export function normalizeLocation(raw: string | null | undefined): string {
  if (typeof raw !== "string") {
    return "";
  }

  const trimmedLower = raw.trim().toLowerCase();
  if (!trimmedLower || NULL_LOCATION_PLACEHOLDERS.has(trimmedLower)) {
    return "";
  }

  const canonicalTokens = tokenizeCanonicalLocation(trimmedLower).filter(
    (tok) => !LOCATION_FILLER_WORDS.has(tok)
  );

  if (canonicalTokens.length === 0) {
    return "";
  }

  const remainingJoined = canonicalTokens.join(" ");
  if (NULL_LOCATION_PLACEHOLDERS.has(remainingJoined)) {
    return "";
  }

  return canonicalTokens.sort().join(" ");
}

export function isDistinctiveLocationToken(token: string): boolean {
  return (
    token.length > 0 &&
    !GENERIC_LANDMARK_TOKENS.has(token) &&
    !/^\d+$/.test(token)
  );
}

/**
 * Returns unique canonical non-generic tokens for a location string.
 */
export function getDistinctiveLocationTokens(
  raw: string | null | undefined
): string[] {
  const norm = normalizeLocation(raw);
  if (!norm) {
    return [];
  }
  return Array.from(
    new Set(norm.split(" ").filter(isDistinctiveLocationToken))
  );
}

export function hasDistinctiveLocationToken(
  raw: string | null | undefined
): boolean {
  return getDistinctiveLocationTokens(raw).length > 0;
}

const DISPLAY_TRAILING_FILLER_PATTERN =
  /^(.*?)(?:[\s,;:-]+(?:er\s+pashe|er\s+pase|er\s+kache|er\s+kachhe|er\s+samne|ke\s+pass|ke\s+paas|ke\s+pas|ke\s+samne|ke\s+niche|ki\s+taraf|elakay|elakai|nearby|near|pashe|pase|kache|kachhe|paas|pass|pas|mein|me|te|pe|par))\s*[,.;:-]*$/i;

/**
 * Strips trailing locative filler words (e.g. "ke paas", "er pashe", "elakay",
 * "te") from a display location while preserving genuine landmark words
 * ("station", "mandir", "Metro") and ensuring the cleaned result stays a
 * literal substring of `maskedText` with at least one distinctive token.
 */
export function normalizeDisplayLocation(
  rawLocation: string | null | undefined,
  maskedText: string
): string | null {
  if (typeof rawLocation !== "string") {
    return null;
  }
  const initial = rawLocation.trim();
  if (!initial) {
    return null;
  }

  let current = initial;
  for (let i = 0; i < 4; i++) {
    const match = DISPLAY_TRAILING_FILLER_PATTERN.exec(current);
    if (!match || !match[1]) {
      break;
    }
    const candidate = match[1].trim();
    if (
      candidate.length < MIN_NORMALIZED_LOCATION_LENGTH ||
      !hasDistinctiveLocationToken(candidate) ||
      !maskedText.includes(candidate)
    ) {
      break;
    }
    if (candidate === current) {
      break;
    }
    current = candidate;
  }

  return current;
}

function hasValidLocationEvidence(loc: string | null | undefined): boolean {
  if (typeof loc !== "string") {
    return false;
  }
  const normalized = normalizeLocation(loc);
  return normalized.length >= MIN_NORMALIZED_LOCATION_LENGTH;
}

/**
 * Deterministic pre-merge location gate. Blocks merging if either location is
 * null, empty, whitespace-only, a placeholder ("unknown", "n/a", "null", "none"),
 * or shorter than 3 characters after normalization.
 */
export function canAttemptMerge(
  locA: string | null | undefined,
  locB: string | null | undefined
): MergeGateResult {
  if (!hasValidLocationEvidence(locA) || !hasValidLocationEvidence(locB)) {
    return { allowed: false, blockReason: "NO_LOCATION_EVIDENCE" };
  }
  return { allowed: true, blockReason: null };
}
