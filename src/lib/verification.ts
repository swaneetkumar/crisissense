import {
  PRANK_CUE_PATTERN,
  hasImmediateThreatCue,
} from "@/lib/cues";
import type {
  AuditorOutput,
  DeduperOutput,
  ExtractorOutput,
  PrioritizerOutput,
} from "@/schemas/agents";
import type { Urgency } from "@/schemas/common";

export const VERIFICATION_THRESHOLDS = {
  LOW_CONFIDENCE: 0.65,
  FALLBACK_CONFIDENCE: 0.8,
  FALLBACK_FLAGGED_URGENCIES: new Set<Urgency>(["critical", "high"]),
  SHORT_NON_ACTIONABLE_MAX_LENGTH: 32,
} as const;

const PRANK_PATTERNS: RegExp[] = [PRANK_CUE_PATTERN];

const EMERGENCY_ACTION_CUE_PATTERN =
  /\b(?:help|bachao|bachaao|madad|sahajjo|flood|paani|pani|jol|fire|ambulance|boat|naav|nauka|injured|hurt|bleeding|khoon|trapped|stuck|stranded|fase|fasa|phanse|atke|drowning|doob|accident|emergency|medical|doctor|rescue)\b/i;

export interface VerificationCandidate {
  maskedText: string;
  extraction: ExtractorOutput | null;
  prioritization?: PrioritizerOutput | null;
  audit?: AuditorOutput | null;
  dedupe?: DeduperOutput | null;
  source?: "gemini" | "fallback" | null;
  injectionSignals?: readonly string[];
  possibleDuplicate?: boolean;
  verificationOutcomeConflict?: boolean;
}

export interface VerificationDecision {
  needs: boolean;
  reasons: string[];
}

/**
 * Returns true if the Auditor flagged any hallucination, returned a non-pass
 * verdict, or requested human verification.
 */
export function hasAuditorFlags(candidate: VerificationCandidate): boolean {
  const audit = candidate.audit;
  if (!audit) {
    return false;
  }
  return (
    audit.hallucination_flags.length > 0 ||
    audit.verdict !== "pass" ||
    audit.needs_human_verification
  );
}

/**
 * Returns true if the Deduper flagged this report as a possible duplicate
 * requiring operator review before merging.
 */
export function hasPossibleDuplicate(candidate: VerificationCandidate): boolean {
  return (
    candidate.possibleDuplicate === true ||
    candidate.dedupe?.decision === "possible_duplicate"
  );
}

/**
 * Deterministically evaluates whether a triaged report requires human
 * operator verification and returns plain-language reasons.
 */
export function needsVerification(
  candidate: VerificationCandidate
): VerificationDecision {
  const extraction = candidate.extraction;
  if (!extraction) {
    return {
      needs: true,
      reasons: ["Extraction failed or unavailable"],
    };
  }

  const reasons: string[] = [];
  const effectiveUrgency = candidate.prioritization?.urgency ?? extraction.urgency;

  if (extraction.confidence < VERIFICATION_THRESHOLDS.LOW_CONFIDENCE) {
    const pct = Math.round(extraction.confidence * 100);
    reasons.push(`Low confidence (${pct}%)`);
  }

  if (extraction.location === null || extraction.location.trim().length === 0) {
    reasons.push("Location missing");
  }

  const hasThreatCue = hasImmediateThreatCue(
    candidate.maskedText,
    extraction.injury_detail
  );
  const isUrgent =
    effectiveUrgency === "critical" || effectiveUrgency === "high";
  const missingCriticalDetails =
    extraction.people_count === null &&
    extraction.injuries === null &&
    extraction.resources_needed.length === 0;
  if ((isUrgent || hasThreatCue) && missingCriticalDetails) {
    reasons.push("Missing critical information");
  }

  const injectionSignals = candidate.injectionSignals ?? [];
  if (injectionSignals.length > 0) {
    reasons.push("Possible prompt injection");
  }

  const trimmedText = candidate.maskedText.trim();
  const matchesPrankPattern = PRANK_PATTERNS.some((p) => p.test(trimmedText));
  const isShortNonActionable =
    trimmedText.length <
      VERIFICATION_THRESHOLDS.SHORT_NON_ACTIONABLE_MAX_LENGTH &&
    extraction.location === null &&
    extraction.people_count === null &&
    extraction.injuries === null &&
    extraction.resources_needed.length === 0 &&
    !EMERGENCY_ACTION_CUE_PATTERN.test(trimmedText);

  if (matchesPrankPattern || isShortNonActionable) {
    reasons.push("Suspicious or prank-like message");
  }

  const isFallback =
    candidate.source === "fallback" ||
    extraction.extraction_mode === "fallback";
  if (
    isFallback &&
    (extraction.confidence < VERIFICATION_THRESHOLDS.FALLBACK_CONFIDENCE ||
      VERIFICATION_THRESHOLDS.FALLBACK_FLAGGED_URGENCIES.has(effectiveUrgency))
  ) {
    reasons.push("Rule-based fallback result");
  }

  if (candidate.prioritization?.disagreement_flagged) {
    reasons.push("Prioritizer disagreement");
  }

  if (hasAuditorFlags(candidate)) {
    const auditReasons = candidate.audit?.verification_reasons ?? [];
    if (auditReasons.length > 0) {
      reasons.push(...auditReasons);
    } else {
      reasons.push("Auditor flagged potential issue");
    }
  }

  if (candidate.verificationOutcomeConflict) {
    reasons.push("Verified report merged with unverified report");
  }

  if (hasPossibleDuplicate(candidate)) {
    reasons.push("Possible duplicate of another report");
  }

  const uniqueReasons = Array.from(new Set(reasons));
  return {
    needs: uniqueReasons.length > 0,
    reasons: uniqueReasons,
  };
}
