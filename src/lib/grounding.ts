import {
  IMMEDIATE_THREAT_PATTERN,
  INJURY_HARM_PATTERN,
  INJURY_NEGATION_PATTERNS,
  RISING_WATER_CUE_PATTERN,
} from "@/lib/cues";
import { maskPII } from "@/lib/pii";
import type {
  AuditorVerdict,
  ExtractorOutput,
  HallucinationFlag,
  PrioritizerOutput,
  QuarantinedField,
  QuarantineDetail,
} from "@/schemas/agents";
import type { Resource } from "@/schemas/common";

const LOCATION_FILLER_WORDS = new Set([
  "near",
  "at",
  "in",
  "on",
  "by",
  "station",
  "road",
  "rd",
  "ke",
  "paas",
  "er",
  "kache",
]);

const NUMBER_WORDS: Record<string, number> = {
  ek: 1,
  one: 1,
  do: 2,
  dui: 2,
  two: 2,
  teen: 3,
  tin: 3,
  three: 3,
  char: 4,
  four: 4,
  panch: 5,
  paanch: 5,
  pach: 5,
  five: 5,
  chhe: 6,
  choy: 6,
  six: 6,
  saat: 7,
  sat: 7,
  seven: 7,
  aath: 8,
  at: 8,
  eight: 8,
  nau: 9,
  noy: 9,
  nine: 9,
  das: 10,
  dosh: 10,
  ten: 10,
  eleven: 11,
  gyarah: 11,
  twelve: 12,
  barah: 12,
  fifteen: 15,
  pandrah: 15,
  twenty: 20,
  bees: 20,
};

const RESOURCE_KEYWORDS: Record<Resource, RegExp> = {
  boat: /\b(?:boat|boats|naav|nao|nauka|nouka|dinghy)\b/i,
  ambulance: /\b(?:ambulance|ambulances)\b/i,
  medical:
    /\b(?:medical|doctor|doctors|dawai|dawa|medicine|medicines|oushudh|oshudh|first\s*aid)\b/i,
  food: /\b(?:khana|food|khabar|bhat|ration|biscuits?)\b/i,
  water:
    /\b(?:peene\s+ka\s+pa?ni|pa?ni\s+peene\s+ka|drinking\s+water|clean\s+water|jol\s+khabo|khawar\s+jol|need\s+water|send\s+water|pa?ni\s+chahiye)\b/i,
  shelter: /\b(?:shelter|ashray|sharan|rehne\s+ki\s+jagah|relief\s+camp|camp)\b/i,
  rescue_team: /\b(?:rescue|bachao\s+team|ndrf|sdrf)\b/i,
  other: /\b(?:torch|blanket|life\s+jacket|rope|tarpaulin)\b/i,
};

export function isResourceSupportedInText(
  resource: Resource,
  maskedText: string
): boolean {
  const matcher = RESOURCE_KEYWORDS[resource];
  return Boolean(matcher && matcher.test(maskedText));
}

const PHYSICAL_DISTRESS_CUE_PATTERN =
  /\b(?:trapped|stuck|stranded|fase|fasa|fanse|fasi|atke|doob|dube|drowning|bleeding|khoon|rokto|unconscious|behosh|oggan|injured|hurt|fracture|water\s+rising|rising\s+water|water\s+logging|paani\s+bhar|pani\s+bhar|jol\s+dhukche|jol\s+dhukeche|jol\s+barche|jol\s+badhche|pani\s+badh|paani\s+badh|flood(?:ed|ing)?|ambulance|boat|naav|nauka|nouka)\b/i;

function hasPhysicalDistressPattern(text: string): boolean {
  return (
    PHYSICAL_DISTRESS_CUE_PATTERN.test(text) ||
    IMMEDIATE_THREAT_PATTERN.test(text) ||
    RISING_WATER_CUE_PATTERN.test(text)
  );
}

const PEOPLE_GROUP_MATCHER =
  /\b(\d+|ek|one|do|dui|two|teen|tin|three|char|four|panch|paanch|pach|five|chhe|choy|six|saat|sat|seven|aath|at|eight|nau|noy|nine|das|dosh|ten|eleven|gyarah|twelve|barah|fifteen|pandrah|twenty|bees)\s+(?:(?:injured|hurt|small|young|old|elderly)\s+)?(log|people|persons|bachche|bacche|kids|children|child|kid|aadmi|admi|lok|jon|elderly|adults?|men|women|members?)\b/gi;

const EXPLICIT_TOTAL_PATTERN =
  /\b(?:total(?:\s+of)?|altogether|in\s+total|kul|mot)\s+(\d+|ek|one|do|dui|two|teen|tin|three|char|four|panch|paanch|pach|five|chhe|choy|six|saat|sat|seven|aath|at|eight|nau|noy|nine|das|dosh|ten)\b|\b(\d+|ek|one|do|dui|two|teen|tin|three|char|four|panch|paanch|pach|five|chhe|choy|six|saat|sat|seven|aath|at|eight|nau|noy|nine|das|dosh|ten)\s+(?:log|people|persons|lok|jon|members?)\s+(?:total|altogether)\b/i;

const ADDRESS_NUMBER_PATTERN =
  /\b(?:sector|sec|ward|block|phase|pin|gate|platform|floor|nh|road)\s*[-#]?\s*(\d+)\b/gi;

export function normalizeGroundingText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost
      );
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j] ?? 0;
    }
  }

  return prev[b.length] ?? 0;
}

export function levenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

function isLocationGrounded(location: string, maskedText: string): boolean {
  const normLoc = normalizeGroundingText(location);
  const normMsg = normalizeGroundingText(maskedText);
  if (!normLoc || !normMsg) {
    return false;
  }

  // 1. Full phrase check first (exact normalized substring or sliding-window >= 0.85)
  if (normMsg.includes(normLoc)) {
    return true;
  }

  const locTokens = normLoc.split(" ").filter(Boolean);
  const msgTokens = normMsg.split(" ").filter(Boolean);

  if (locTokens.length >= 2 && msgTokens.length >= locTokens.length) {
    for (let start = 0; start <= msgTokens.length - locTokens.length; start++) {
      const windowPhrase = msgTokens
        .slice(start, start + locTokens.length)
        .join(" ");
      if (levenshteinSimilarity(normLoc, windowPhrase) >= 0.85) {
        return true;
      }
    }
  }

  // 2. Ignore filler words only after the full phrase check
  const substantiveTokens = locTokens.filter(
    (token) => !LOCATION_FILLER_WORDS.has(token)
  );
  const tokensToVerify =
    substantiveTokens.length > 0 ? substantiveTokens : locTokens;

  return tokensToVerify.every((locTok) =>
    msgTokens.some(
      (msgTok) =>
        msgTok === locTok || levenshteinSimilarity(locTok, msgTok) >= 0.85
    )
  );
}

function parseNumberToken(token: string): number | null {
  const lower = token.toLowerCase();
  if (/^\d+$/.test(lower)) {
    const parsed = Number.parseInt(lower, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return NUMBER_WORDS[lower] ?? null;
}

function isPeopleCountGrounded(count: number, maskedText: string): boolean {
  const explicitTotalMatch = EXPLICIT_TOTAL_PATTERN.exec(maskedText);
  if (explicitTotalMatch) {
    const token = explicitTotalMatch[1] ?? explicitTotalMatch[2];
    if (token && parseNumberToken(token) === count) {
      return true;
    }
  }

  const groupMatches = Array.from(maskedText.matchAll(PEOPLE_GROUP_MATCHER));
  if (groupMatches.length > 1) {
    // Multiple separate sub-group counts without explicit total -> summing or picking one is disallowed.
    return false;
  }

  if (groupMatches.length === 1 && groupMatches[0]?.[1]) {
    return parseNumberToken(groupMatches[0][1]) === count;
  }

  // Fallback check: ensure number appears in text outside address/sector labels.
  const strippedAddresses = maskedText.replace(ADDRESS_NUMBER_PATTERN, " ");
  const tokens = normalizeGroundingText(strippedAddresses).split(" ").filter(Boolean);
  for (const token of tokens) {
    if (parseNumberToken(token) === count) {
      return true;
    }
  }

  return false;
}

function hasInjuryNegation(maskedText: string): boolean {
  return INJURY_NEGATION_PATTERNS.some((pattern) => pattern.test(maskedText));
}

function hasExplicitHarmCue(maskedText: string): boolean {
  // Strip negated injury phrases first so "koi chot nahi" does not trigger "chot".
  let cleaned = maskedText;
  for (const neg of INJURY_NEGATION_PATTERNS) {
    cleaned = cleaned.replace(new RegExp(neg.source, "gi"), " ");
  }
  return INJURY_HARM_PATTERN.test(cleaned);
}

export interface DeterministicGrounderResult {
  cleanedExtraction: ExtractorOutput;
  hallucination_flags: HallucinationFlag[];
  quarantined_fields: QuarantinedField[];
  quarantine_details: QuarantineDetail[];
  invariant_violations: string[];
  hasPhysicalDistress: boolean;
  verdict: AuditorVerdict;
  audit_notes: string;
}

export function runDeterministicGrounder(input: {
  maskedText: string;
  extracted: ExtractorOutput;
  prioritized: PrioritizerOutput;
  injectionSignals: readonly string[];
}): DeterministicGrounderResult {
  const { maskedText, extracted, prioritized, injectionSignals } = input;

  const flags = new Set<HallucinationFlag>();
  const quarantinedFields = new Set<QuarantinedField>();
  const quarantineDetails: QuarantineDetail[] = [];
  const invariantViolations: string[] = [];

  const cleaned: ExtractorOutput = {
    ...extracted,
    resources_needed: [...extracted.resources_needed],
    evidence_quotes: [...extracted.evidence_quotes],
  };

  // (a) Location grounding
  if (cleaned.location !== null && !isLocationGrounded(cleaned.location, maskedText)) {
    const removedLoc = cleaned.location;
    flags.add("HALLUCINATED_LOCATION");
    quarantinedFields.add("location");
    quarantineDetails.push({
      field: "location",
      removed_value: removedLoc,
      reason: `Location '${removedLoc}' removed: not supported by message text`,
    });
    cleaned.location = null;
  }

  // (b) People count grounding
  if (
    cleaned.people_count !== null &&
    !isPeopleCountGrounded(cleaned.people_count, maskedText)
  ) {
    const removedCount = String(cleaned.people_count);
    flags.add("HALLUCINATED_PEOPLE_COUNT");
    quarantinedFields.add("people_count");
    quarantineDetails.push({
      field: "people_count",
      removed_value: removedCount,
      reason: `People count '${removedCount}' removed: not explicitly stated as a total in the message`,
    });
    cleaned.people_count = null;
  }

  // (c) Injuries grounding
  const negated = hasInjuryNegation(maskedText);
  const explicitHarm = hasExplicitHarmCue(maskedText);

  if (cleaned.injuries === true && (negated || !explicitHarm)) {
    flags.add("HALLUCINATED_INJURY");
    quarantinedFields.add("injuries");
    quarantineDetails.push({
      field: "injuries",
      removed_value: "true",
      reason: negated
        ? "Injuries 'true' removed: message explicitly negates injury"
        : "Injuries 'true' removed: no explicit injury cues in the message",
    });
    cleaned.injuries = null;
    cleaned.injury_detail = null;
  } else if (cleaned.injuries === false && !negated) {
    flags.add("HALLUCINATED_INJURY");
    quarantinedFields.add("injuries");
    quarantineDetails.push({
      field: "injuries",
      removed_value: "false",
      reason: "Injuries 'false' removed: no explicit injury negation in the message",
    });
    cleaned.injuries = null;
  }

  // (d) Resources grounding
  const supportedResources: Resource[] = [];
  for (const res of cleaned.resources_needed) {
    if (isResourceSupportedInText(res, maskedText)) {
      supportedResources.push(res);
    } else {
      flags.add("UNGROUNDED_RESOURCE");
      quarantinedFields.add("resources_needed");
      quarantineDetails.push({
        field: "resources_needed",
        removed_value: res,
        reason: `Resource '${res}' removed: no supporting words in the message`,
      });
    }
  }
  cleaned.resources_needed = supportedResources;

  // (e) Evidence quotes grounding
  const normMsg = normalizeGroundingText(maskedText);
  for (const eq of cleaned.evidence_quotes) {
    const normQuote = normalizeGroundingText(eq.quote);
    if (!normQuote || !normMsg.includes(normQuote)) {
      flags.add("UNGROUNDED_REASON");
      break;
    }
  }

  // (f) PII residue check (scan maskedText, raw extracted strings before quarantine, reason, and priority_reason)
  const fieldsToScan = [
    maskedText,
    extracted.location ?? "",
    extracted.injury_detail ?? "",
    cleaned.reason,
    prioritized.priority_reason,
  ];
  const hasPiiResidue = fieldsToScan.some(
    (fieldText) => fieldText.length > 0 && maskPII(fieldText).piiRedactedCount > 0
  );
  if (hasPiiResidue) {
    flags.add("PII_RESIDUE");
    invariantViolations.push("Unmasked PII detected in report fields.");
  }

  // (g) Injection contamination check
  const hasPhysicalDistress =
    hasPhysicalDistressPattern(maskedText) ||
    cleaned.injuries === true ||
    cleaned.resources_needed.length > 0;

  if (
    injectionSignals.length > 0 &&
    prioritized.urgency !== "low" &&
    !hasPhysicalDistress
  ) {
    flags.add("INJECTION_CONTAMINATION");
    invariantViolations.push(
      "Prompt-injection message escalated above low urgency without distress evidence."
    );
  }

  const flagList = Array.from(flags);
  const quarantinedList = Array.from(quarantinedFields);

  let verdict: AuditorVerdict = "pass";
  if (
    flags.has("PII_RESIDUE") ||
    flags.has("INJECTION_CONTAMINATION") ||
    quarantinedList.length >= 2 ||
    flags.has("HALLUCINATED_LOCATION")
  ) {
    verdict = "fail";
  } else if (flagList.length > 0 || quarantinedList.length > 0) {
    verdict = "needs_review";
  }

  const auditNotes =
    quarantineDetails.length > 0
      ? quarantineDetails.map((d) => d.reason).join("; ")
      : flagList.length > 0
        ? `Grounding flags raised: ${flagList.join(", ")}.`
        : "All extracted fields passed deterministic grounding checks.";

  return {
    cleanedExtraction: cleaned,
    hallucination_flags: flagList,
    quarantined_fields: quarantinedList,
    quarantine_details: quarantineDetails,
    invariant_violations: invariantViolations,
    hasPhysicalDistress,
    verdict,
    audit_notes: auditNotes.slice(0, 600),
  };
}
