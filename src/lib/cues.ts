import type { Urgency } from "@/schemas/common";

export const PRIORITY_TIER_THRESHOLDS = {
  CRITICAL: 75,
  HIGH: 50,
  MEDIUM: 25,
} as const;

export function scoreToUrgencyTier(score: number): Urgency {
  if (score >= PRIORITY_TIER_THRESHOLDS.CRITICAL) return "critical";
  if (score >= PRIORITY_TIER_THRESHOLDS.HIGH) return "high";
  if (score >= PRIORITY_TIER_THRESHOLDS.MEDIUM) return "medium";
  return "low";
}

/**
 * Client-safe emergency cue patterns shared by the fallback extractor,
 * Prioritizer, Auditor deterministic grounder, and verification rules so
 * threat, injury, rising-water, and vulnerable-person cues never drift.
 */
export const IMMEDIATE_THREAT_PATTERN =
  /\b(?:trapped|stuck|stranded|collapsed|fase(?:\s+hue)?|fasa|fanse|fasi|phanse(?:\s+hue)?|phasa|atke(?:\s+(?:gechi|geche|achi))?|doob|dube(?:\s+(?:geche|gechi|jacche|jachhe))?|drowning|bleeding|khoon|rokto|unconscious|behosh|oggan|submerged|chest\s+deep|neck\s+deep|gale\s+tak)\b/i;

export const VULNERABLE_GROUP_CUE_PATTERN =
  /\b(?:kids|kid|child|children|bacche|bachche|baccha|bacha|shishu|buro|dadu|thakuma|boorha|budha|bujurg|buzurg|briddho|bridhho|elderly|senior|old\s+(?:man|woman|person|people)|disabled|handicapped|divyang|pregnant|garbhavati|infant|baby)\b/i;

export const RISING_WATER_CUE_PATTERN =
  /(?:\b(?:water\s+rising(?:\s+fast)?|rising\s+water|water\s+logging|waterlogging|paani\s+bhar|pani\s+bhar|paani\s+aa|pani\s+aa|pani\s+badh|paani\s+badh|jol\s+dhukche|jol\s+dhukeche|jol\s+barche|jol\s+badhche|jol\s+bereche|jol\s+asche|jol\s+bharche|floodwater|flooded)\b|(?:^|[\s,.;!?])पानी\s+(?:(?:bahut|zyada|bohot)\s+)?(?:badh|bhar))/i;

export const INJURY_NEGATION_PATTERNS: RegExp[] = [
  /\b(?:no|not|without|zero)\s+(?:one\s+)?(?:injur(?:y|ies|ed)|hurt|bleeding|wounded)\b/i,
  /\b(?:nobody|no\s*one)\s+(?:is\s+|was\s+)?(?:injured|hurt)\b/i,
  /\b(?:not\s+injured|not\s+hurt|uninjured)\b/i,
  /\bkoi\s+(?:chot|zakhmi|ghayal|nuksan)\s+(?:nahi|nahin|nhi|na)\b/i,
  /\bkisi\s+ko\s+chot\s+(?:nahi|nahin|nhi)\b/i,
  /\bchot\s+(?:nahi|nahin|nhi)\s+(?:lagi|lgi|hai|h|hain|aayi)\b/i,
  /\bkono\s+(?:chot|rokto|khoti)\s+nei\b/i,
  /\bkeu\s+(?:ahoto|ghayal)\s+(?:noy|nei|na)\b/i,
  /\bchot\s+(?:nei|lage\s*ni|lageni)\b/i,
];

/**
 * Explicit positive injury/medical trauma cues used by the deterministic
 * fallback extractor after ruling out explicit negation statements.
 */
export const INJURY_POSITIVE_PATTERN =
  /\b(?:injured|injuries|injury|hurt|bleeding|wound(?:ed)?|fracture|unconscious|khoon(?:\s+beh\s+(?:raha|rha)(?:\s+(?:hai|h))?)?|chot\s+(?:lagi|lgi|laga|lga|aayi|hy)(?:\s+(?:hai|h))?|ghayal|zakhmi|ahoto|rokto|behosh|oggan)\b/i;

/**
 * Broader injury/harm cue list used by the deterministic Auditor grounder to
 * accept grounded injury fields (including terms like bare "chot" or "accident").
 */
export const INJURY_HARM_PATTERN =
  /\b(?:injured|injuries|injury|hurt|bleeding|khoon|chot|ghayal|zakhmi|rokto|ahoto|behosh|oggan|dard|betha|accident|fracture|wound(?:ed)?)\b/i;

export const PRANK_CUE_PATTERN =
  /\b(?:lol|lmao|rofl|haha+|hehe+|just\s+testing|testing\s+this|test\s+message|prank|jk)\b/i;

/**
 * Returns true if the message or injury detail contains an immediate threat-to-life
 * or entrapment cue.
 */
export function hasImmediateThreatCue(
  maskedText: string,
  injuryDetail?: string | null
): boolean {
  const combined = injuryDetail ? `${maskedText} ${injuryDetail}` : maskedText;
  return IMMEDIATE_THREAT_PATTERN.test(combined);
}

/**
 * Returns the first matching immediate-threat cue phrase (e.g. "stuck", "trapped",
 * "atke gechi"), or null if none is present.
 */
export function findImmediateThreatCue(
  maskedText: string,
  injuryDetail?: string | null
): string | null {
  const combined = injuryDetail ? `${maskedText} ${injuryDetail}` : maskedText;
  const match = IMMEDIATE_THREAT_PATTERN.exec(combined);
  return match?.[0] ?? null;
}
