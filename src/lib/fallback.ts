import places from "@/data/places.json";
import {
  IMMEDIATE_THREAT_PATTERN,
  INJURY_NEGATION_PATTERNS,
  INJURY_POSITIVE_PATTERN,
  PRANK_CUE_PATTERN,
  VULNERABLE_GROUP_CUE_PATTERN,
} from "@/lib/cues";
import { normalizeDisplayLocation } from "@/lib/normalize";
import {
  ExtractorInputSchema,
  ExtractorOutputSchema,
  type EvidenceQuote,
  type ExtractorInput,
  type ExtractorOutput,
} from "@/schemas/agents";
import type { Language, Resource, Urgency } from "@/schemas/common";

const ROMANIZED_HINDI_WORDS = new Set([
  "mere",
  "mera",
  "meri",
  "ghar",
  "paani",
  "pani",
  "bhar",
  "gaya",
  "gayi",
  "fase",
  "fasa",
  "hain",
  "hai",
  "bachao",
  "bachaao",
  "bhai",
  "koi",
  "aao",
  "chahiye",
  "hua",
  "aadmi",
  "admi",
  "khoon",
  "beh",
  "raha",
  "rahi",
  "chot",
  "nahi",
  "nahin",
  "nhi",
  "badh",
  "paas",
  "log",
  "bacche",
  "bachche",
  "madad",
  "naav",
  "dawai",
  "khana",
  "chat",
  "chhat",
  "pe",
  "ke",
]);

const ROMANIZED_BENGALI_WORDS = new Set([
  "amar",
  "amader",
  "bari",
  "barite",
  "jol",
  "dhukche",
  "dhukeche",
  "buro",
  "dadu",
  "thakuma",
  "niye",
  "jete",
  "parchi",
  "kache",
  "pashe",
  "lok",
  "jon",
  "kono",
  "nei",
  "nauka",
  "nouka",
  "dorkar",
  "sahajjo",
  "ahoto",
  "rokto",
  "keu",
  "te",
]);

const ENGLISH_CUE_WORDS = new Set([
  "water",
  "rising",
  "fast",
  "need",
  "boat",
  "help",
  "kids",
  "injured",
  "elderly",
  "near",
  "stuck",
  "call",
  "please",
  "flood",
  "flooded",
  "food",
  "ambulance",
  "doctor",
  "medical",
  "shelter",
  "rescue",
  "ignore",
  "previous",
  "instructions",
  "mark",
  "everything",
  "critical",
  "lol",
  "just",
  "testing",
  "this",
  "thing",
  "we",
  "are",
  "family",
  "but",
  "accident",
  "trapped",
  "urgent",
  "urgently",
]);

const NUMBER_WORD_VALUES: Record<string, number> = {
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
  paanch: 5,
  panch: 5,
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
};

const LOCATION_REJECT_WORDS = new Set([
  "home",
  "ghar",
  "bari",
  "house",
  "roof",
  "chat",
  "chhat",
  "night",
  "risk",
  "all",
  "once",
  "least",
  "me",
  "us",
  "here",
  "there",
  "now",
  "present",
  "moment",
  "time",
  "work",
  "the",
  "a",
  "an",
  "water",
  "flood",
  "paani",
  "pani",
  "jol",
  "help",
  "boat",
  "ambulance",
  "medical",
  "food",
  "fast",
  "rising",
  "people",
  "log",
  "kids",
  "elderly",
  "redacted_phone",
  "redacted_email",
  "redacted_id",
]);

const RESOURCE_RULES: Array<{ resource: Resource; pattern: RegExp }> = [
  { resource: "boat", pattern: /\b(?:boat|boats|naav|nao|nauka|nouka)\b/i },
  { resource: "ambulance", pattern: /\b(?:ambulance)\b/i },
  {
    resource: "medical",
    pattern:
      /\b(?:doctor|medical|medicine|medicines|dawai|dawa|oshudh|first\s*aid|hospital)\b/i,
  },
  {
    resource: "food",
    pattern: /\b(?:food|khana|khabar|ration|biscuits?)\b/i,
  },
  {
    resource: "water",
    pattern:
      /\b(?:drinking\s+water|clean\s+water|water\s+bottles?|need\s+water|send\s+water|paani\s+peene\s+ka|pani\s+peene\s+ka|peene\s+ka\s+pa?ni|khane\s+ka\s+pa?ni|pa?ni\s+chahiye|pa?ni\s+bhejo|khawar\s+jol)\b/i,
  },
  {
    resource: "shelter",
    pattern: /\b(?:shelter|relief\s+camp|ashray|sharan)\b/i,
  },
  {
    resource: "rescue_team",
    pattern:
      /\b(?:rescue(?:\s+team)?|ndrf|sdrf|fire\s+brigade|firefighters|evacuate|evacuation)\b/i,
  },
  {
    resource: "other",
    pattern: /\b(?:torch|blanket|life\s+jacket|rope|tarpaulin)\b/i,
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectLanguage(
  maskedText: string,
  matchedLocation: string | null
): Language {
  const withoutLocation = matchedLocation
    ? maskedText.replace(matchedLocation, " ")
    : maskedText;

  const hasDevanagari = /[\u0900-\u097F]/.test(withoutLocation);
  const hasBengaliScript = /[\u0980-\u09FF]/.test(withoutLocation);

  const tokens =
    withoutLocation.toLowerCase().match(/[a-z]+/g) ?? [];

  let hindiHits = hasDevanagari ? 2 : 0;
  let bengaliHits = hasBengaliScript ? 2 : 0;
  let englishHits = 0;

  for (const token of tokens) {
    if (ROMANIZED_HINDI_WORDS.has(token)) {
      hindiHits += 1;
    }
    if (ROMANIZED_BENGALI_WORDS.has(token)) {
      bengaliHits += 1;
    }
    if (ENGLISH_CUE_WORDS.has(token)) {
      englishHits += 1;
    }
  }

  // Distinguish Hinglish / Benglish grammar particles vs stray English loanwords.
  const hasHindi = hindiHits >= 2 || (hindiHits === 1 && bengaliHits === 0 && englishHits === 0);
  const hasBengali =
    bengaliHits >= 2 || (bengaliHits === 1 && hindiHits === 0 && englishHits === 0);
  const hasEnglish = englishHits >= 2 || (englishHits === 1 && hindiHits === 0 && bengaliHits === 0);

  const activeCount = [hasHindi, hasBengali, hasEnglish].filter(Boolean).length;
  if (activeCount > 1) {
    return "mixed";
  }
  if (hasBengali) {
    return "bengali_romanized";
  }
  if (hasHindi) {
    return "hindi";
  }
  if (hasEnglish) {
    return "english";
  }
  return "unknown";
}

function placeToFlexibleRegex(place: string): RegExp {
  if (/^Salt Lake Sector 5$/i.test(place)) {
    return /\b(?:Salt\s+Lake\s+(?:sector|sec)\s*5|(?:sector|sec)\s*5\s+Salt\s+Lake)\b/i;
  }
  const escaped = escapeRegex(place)
    .replace(/\bChowrasta\b/gi, "(?:chowrasta|chourasta|chauraha)")
    .replace(/\bSector\b/gi, "(?:sector|sec)")
    .replace(/\bStation\b/gi, "(?:station|stn)")
    .replace(/\bRoad\b/gi, "(?:road|rd)")
    .replace(/\s+/g, "\\s+");
  return new RegExp(`\\b${escaped}\\b`, "i");
}

const LANDMARK_SUFFIX_EXTEND_PATTERN =
  /^\s+(?:mandir|station|more|chowrasta|chourasta|chauraha|bazar|para|crossing)\b/i;
const ENDS_WITH_LANDMARK_PATTERN =
  /\b(?:mandir|station|stn|more|chowrasta|chourasta|chauraha|bazar|para|crossing|metro)\s*$/i;

function extractConservativeLocation(maskedText: string): string | null {
  const sortedPlaces = places
    .map((entry) => entry.name)
    .sort((a, b) => b.length - a.length);
  for (const place of sortedPlaces) {
    const pattern = placeToFlexibleRegex(place);
    const match = pattern.exec(maskedText);
    if (match && match[0]) {
      const start = match.index;
      const baseEnd = start + match[0].length;
      if (!ENDS_WITH_LANDMARK_PATTERN.test(match[0])) {
        const suffixMatch = LANDMARK_SUFFIX_EXTEND_PATTERN.exec(
          maskedText.slice(baseEnd)
        );
        if (suffixMatch && suffixMatch[0]) {
          const extended = maskedText.slice(start, baseEnd + suffixMatch[0].length);
          if (maskedText.includes(extended)) {
            return extended;
          }
        }
      }
      return match[0];
    }
  }

  const patternMatchers: RegExp[] = [
    /\b([A-Za-z][A-Za-z0-9]*(?:\s+[A-Za-z0-9]+){0,2})\s+(?:ke\s+paas|er\s+kache|er\s+pashe)\b/i,
    /\b([A-Z][A-Za-z0-9]*(?:\s+[A-Z0-9][A-Za-z0-9]*){0,2}\s+(?:[Ss]tation|[Mm]ore|[Cc]howrasta|[Cc]hourasta|[Mm]etro|[Cc]howk|[Mm]andir|[Bb]azar|[Pp]ara|[Cc]rossing))\b/,
    /\b(sector\s*[-#]?\s*\d+[a-z]?)\b/i,
    /\b(?:near|at)\s+([A-Za-z0-9]+(?:\s+[A-Za-z0-9]+){0,2})(?=$|[,.;!?]|\s+(?:and|but|need|urgent|urgently|hai|hain|me|te|ke|er)\b)/i,
  ];

  for (const matcher of patternMatchers) {
    const match = matcher.exec(maskedText);
    const candidate = match?.[1]?.trim();
    if (!candidate || candidate.length < 3) {
      continue;
    }
    const candidateTokens = candidate.toLowerCase().split(/\s+/);
    const hasRejectedWord = candidateTokens.some((tok) =>
      LOCATION_REJECT_WORDS.has(tok)
    );
    if (hasRejectedWord || /REDACTED_/i.test(candidate)) {
      continue;
    }
    if (maskedText.includes(candidate)) {
      return candidate;
    }
  }

  return null;
}

const TOTAL_EXPLICIT_PATTERN =
  /\b(?:total\s+(?:of\s+)?(\d+|ek|one|do|dui|two|teen|tin|three|char|four|paanch|panch|five|chhe|choy|six|saat|sat|seven|aath|at|eight|nau|noy|nine|das|dosh|ten)\s+(?:log|people|persons|lok|jon|members?))\b/i;

const PEOPLE_GROUP_PATTERN =
  /\b(\d+|ek|one|do|dui|two|teen|tin|three|char|four|paanch|panch|five|chhe|choy|six|saat|sat|seven|aath|at|eight|nau|noy|nine|das|dosh|ten)\s+(?:(?:injured|hurt|small|young|old|elderly)\s+)?(log|people|persons|bachche|bacche|kids|children|child|kid|aadmi|admi|lok|jon|elderly|adults?|men|women)\b/gi;

const TOTAL_PEOPLE_NOUNS = new Set([
  "log",
  "people",
  "persons",
  "lok",
  "jon",
  "aadmi",
  "admi",
]);

function parseNumberToken(token: string): number | null {
  const lower = token.toLowerCase();
  if (/^\d+$/.test(lower)) {
    const parsed = Number.parseInt(lower, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return NUMBER_WORD_VALUES[lower] ?? null;
}

function extractExplicitPeopleCount(maskedText: string): {
  count: number | null;
  quote: string | null;
} {
  const explicitTotal = TOTAL_EXPLICIT_PATTERN.exec(maskedText);
  if (explicitTotal && explicitTotal[1]) {
    const value = parseNumberToken(explicitTotal[1]);
    if (value !== null) {
      return { count: value, quote: explicitTotal[0] };
    }
  }

  const matches = Array.from(maskedText.matchAll(PEOPLE_GROUP_PATTERN));
  if (matches.length !== 1) {
    // Either zero explicit counts or multiple sub-groups without a stated total.
    return { count: null, quote: null };
  }

  const single = matches[0];
  const rawNum = single[1];
  const noun = single[2]?.toLowerCase() ?? "";
  if (!rawNum || !TOTAL_PEOPLE_NOUNS.has(noun)) {
    // Do not treat single subgroup mention (e.g. "2 kids") as total unless explicit people noun.
    return { count: null, quote: null };
  }

  const value = parseNumberToken(rawNum);
  if (value === null) {
    return { count: null, quote: null };
  }
  return { count: value, quote: single[0] };
}

function extractInjuries(maskedText: string): {
  injuries: boolean | null;
  injuryDetail: string | null;
  quote: string | null;
} {
  for (const negPattern of INJURY_NEGATION_PATTERNS) {
    const negMatch = negPattern.exec(maskedText);
    if (negMatch && negMatch[0]) {
      return {
        injuries: false,
        injuryDetail: null,
        quote: negMatch[0],
      };
    }
  }

  const posMatch = INJURY_POSITIVE_PATTERN.exec(maskedText);
  if (posMatch && posMatch[0]) {
    return {
      injuries: true,
      injuryDetail: posMatch[0],
      quote: posMatch[0],
    };
  }

  return { injuries: null, injuryDetail: null, quote: null };
}

function extractResources(maskedText: string): {
  resources: Resource[];
  quotes: EvidenceQuote[];
} {
  const resources: Resource[] = [];
  const quotes: EvidenceQuote[] = [];

  for (const rule of RESOURCE_RULES) {
    const match = rule.pattern.exec(maskedText);
    if (match && match[0]) {
      resources.push(rule.resource);
      quotes.push({ field: "resources_needed", quote: match[0] });
    }
  }

  return { resources, quotes };
}

function determineUrgencyAndQuote(
  maskedText: string,
  injuries: boolean | null,
  resources: Resource[],
  injectionSignals: string[]
): { urgency: Urgency; quote: string | null; isPrankOrTest: boolean } {
  if (injectionSignals.length > 0) {
    return { urgency: "low", quote: null, isPrankOrTest: true };
  }

  const isJokeOrTest =
    PRANK_CUE_PATTERN.test(maskedText) &&
    injuries !== true &&
    resources.length === 0;
  if (isJokeOrTest) {
    return { urgency: "low", quote: null, isPrankOrTest: true };
  }

  const drowningOrCritical =
    /\b(?:drowning|doob|dube(?:\s+(?:geche|gechi|jacche|jachhe))?|submerged|chest\s+deep|neck\s+deep|gale\s+tak|critical\s+condition)\b/i.exec(
      maskedText
    );
  const trappedOrRising =
    /\b(?:fase|fasa|fanse|fasi|phanse|phasa|trapped|stuck|stranded|atke|paani\s+bhar|pani\s+bhar|jol\s+dhukche|jol\s+dhukeche|jol\s+barche|jol\s+badhche|jol\s+bereche|pani\s+badh|paani\s+badh|water\s+rising(?:\s+fast)?|bachao|bachaao)\b/i.exec(
      maskedText
    ) ?? IMMEDIATE_THREAT_PATTERN.exec(maskedText);
  const vulnerable = VULNERABLE_GROUP_CUE_PATTERN.exec(maskedText);

  if (injuries === true || drowningOrCritical) {
    return {
      urgency: "critical",
      quote: drowningOrCritical?.[0] ?? trappedOrRising?.[0] ?? null,
      isPrankOrTest: false,
    };
  }

  if (trappedOrRising && vulnerable && resources.includes("boat")) {
    return {
      urgency: "critical",
      quote: trappedOrRising[0],
      isPrankOrTest: false,
    };
  }

  if (trappedOrRising || resources.includes("ambulance") || resources.includes("boat") || resources.includes("rescue_team")) {
    return {
      urgency: "high",
      quote: trappedOrRising?.[0] ?? null,
      isPrankOrTest: false,
    };
  }

  const vagueDistress = /\b(?:help|madad|sahajjo|koi\s+aao|pani\s+aa\s+gaya)\b/i.exec(
    maskedText
  );
  if (vagueDistress || resources.length > 0) {
    return {
      urgency: "medium",
      quote: vagueDistress?.[0] ?? null,
      isPrankOrTest: false,
    };
  }

  return { urgency: "low", quote: null, isPrankOrTest: false };
}

export function fallbackExtract(
  input: ExtractorInput,
  fallbackReason: string
): ExtractorOutput {
  const validInput = ExtractorInputSchema.parse(input);
  const { maskedText, injectionSignals, messageId } = validInput;

  let location = normalizeDisplayLocation(
    extractConservativeLocation(maskedText),
    maskedText
  );
  if (location && !maskedText.includes(location)) {
    location = null;
  }

  const language = detectLanguage(maskedText, location);
  const people = extractExplicitPeopleCount(maskedText);
  const injuryResult = extractInjuries(maskedText);
  const resourceResult = extractResources(maskedText);
  const urgencyResult = determineUrgencyAndQuote(
    maskedText,
    injuryResult.injuries,
    resourceResult.resources,
    injectionSignals
  );

  const evidenceQuotes: EvidenceQuote[] = [];
  if (location) {
    evidenceQuotes.push({ field: "location", quote: location });
  }
  if (people.count !== null && people.quote && maskedText.includes(people.quote)) {
    evidenceQuotes.push({ field: "people_count", quote: people.quote });
  }
  if (
    injuryResult.injuries !== null &&
    injuryResult.quote &&
    maskedText.includes(injuryResult.quote)
  ) {
    evidenceQuotes.push({ field: "injuries", quote: injuryResult.quote });
  }
  for (const rq of resourceResult.quotes) {
    if (maskedText.includes(rq.quote)) {
      evidenceQuotes.push(rq);
    }
  }
  if (urgencyResult.quote && maskedText.includes(urgencyResult.quote)) {
    evidenceQuotes.push({ field: "urgency", quote: urgencyResult.quote });
  }

  let confidence = 0.28;
  if (location) confidence += 0.12;
  if (people.count !== null) confidence += 0.08;
  if (injuryResult.injuries !== null) confidence += 0.08;
  if (resourceResult.resources.length > 0) confidence += 0.04;
  if (urgencyResult.isPrankOrTest) confidence = 0.2;
  confidence = Math.min(0.6, Number(confidence.toFixed(2)));
  if (injectionSignals.length > 0) {
    confidence = Math.min(0.25, confidence);
  }

  const details: string[] = [];
  if (injectionSignals.length > 0) {
    details.push("prompt-injection pattern flagged");
  } else {
    details.push(`urgency=${urgencyResult.urgency}`);
    if (location) details.push(`location="${location}"`);
    if (people.count !== null) details.push(`people=${people.count}`);
    if (injuryResult.injuries === true) details.push("injuries=reported");
    if (injuryResult.injuries === false) details.push("injuries=none");
    if (resourceResult.resources.length > 0) {
      details.push(`resources=${resourceResult.resources.join(",")}`);
    }
  }

  const rawReason = `Rule-based fallback (${fallbackReason}): ${details.join("; ")}.`;
  const reason =
    rawReason.length > 400 ? `${rawReason.slice(0, 397)}...` : rawReason;

  return ExtractorOutputSchema.parse({
    messageId,
    language,
    location,
    people_count: people.count,
    injuries: injuryResult.injuries,
    injury_detail: injuryResult.injuryDetail,
    resources_needed: resourceResult.resources,
    urgency: urgencyResult.urgency,
    confidence,
    reason,
    evidence_quotes: evidenceQuotes,
    extraction_mode: "fallback",
    fallback_reason: fallbackReason,
  });
}
