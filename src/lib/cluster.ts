import { normalizeLocation } from "@/lib/normalize";
import type { Language, Resource, Urgency, VerificationStatus } from "@/schemas/common";

const URGENCY_RANK: Record<Urgency, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export function maxUrgency(a: Urgency, b: Urgency): Urgency {
  return URGENCY_RANK[b] > URGENCY_RANK[a] ? b : a;
}

export interface ClusterAggregationMember {
  id: string;
  maskedText: string;
  receivedAt: string;
  language: Language;
  location: string | null;
  people_count: number | null;
  injuries: boolean | null;
  injury_detail: string | null;
  resources_needed: readonly Resource[];
  urgency: Urgency;
  priority_score: number;
  confidence: number;
  verification_status: VerificationStatus;
}

export interface AggregatedClusterFields {
  primary_report_id: string;
  member_report_ids: string[];
  primary_masked_text: string;
  language: Language;
  location: string | null;
  urgency: Urgency;
  priority_score: number;
  people_count: number | null;
  people_count_note: string | null;
  injuries: boolean | null;
  injury_detail: string | null;
  resources_needed: Resource[];
  confidence: number;
  receivedAt: string;
  verificationOutcomeConflict: boolean;
  hasNeedsVerificationMember: boolean;
}

/**
 * Safely aggregates multiple reports inside a cluster without ever summing
 * people counts across reports or inventing missing values.
 */
export function aggregateClusterMembers(
  members: readonly ClusterAggregationMember[]
): AggregatedClusterFields {
  if (members.length === 0) {
    throw new Error("Cannot aggregate an empty cluster");
  }

  let primary = members[0]!;
  for (let i = 1; i < members.length; i++) {
    const candidate = members[i]!;
    if (candidate.confidence > primary.confidence) {
      primary = candidate;
    } else if (
      candidate.confidence === primary.confidence &&
      Date.parse(candidate.receivedAt) < Date.parse(primary.receivedAt)
    ) {
      primary = candidate;
    }
  }

  let highestUrgency: Urgency = members[0]!.urgency;
  let maxScore = members[0]!.priority_score;
  let latestMs = Date.parse(members[0]!.receivedAt) || 0;
  let latestIso = members[0]!.receivedAt;

  const resourceSet = new Set<Resource>();
  let maxPeopleCount: number | null = null;
  let peopleCountReporters = 0;

  let anyInjuryTrue = false;
  let anyInjuryFalse = false;
  let anyInjuryNull = false;
  const injuryDetails: string[] = [];

  let hasVerifiedMember = false;
  let hasUnverifiedMember = false;
  let hasNeedsVerificationMember = false;

  for (const m of members) {
    highestUrgency = maxUrgency(highestUrgency, m.urgency);
    if (m.priority_score > maxScore) {
      maxScore = m.priority_score;
    }

    const mMs = Date.parse(m.receivedAt) || 0;
    if (mMs > latestMs) {
      latestMs = mMs;
      latestIso = m.receivedAt;
    }

    for (const res of m.resources_needed) {
      resourceSet.add(res);
    }

    if (m.people_count !== null) {
      peopleCountReporters += 1;
      if (maxPeopleCount === null || m.people_count > maxPeopleCount) {
        maxPeopleCount = m.people_count;
      }
    }

    if (m.injuries === true) {
      anyInjuryTrue = true;
      if (m.injury_detail && !injuryDetails.includes(m.injury_detail)) {
        injuryDetails.push(m.injury_detail);
      }
    } else if (m.injuries === false) {
      anyInjuryFalse = true;
    } else {
      anyInjuryNull = true;
    }

    if (
      m.verification_status === "confirmed" ||
      m.verification_status === "edited"
    ) {
      hasVerifiedMember = true;
    } else if (m.verification_status !== "rejected") {
      hasUnverifiedMember = true;
    }

    if (m.verification_status === "needs_verification") {
      hasNeedsVerificationMember = true;
    }
  }

  let mergedInjuries: boolean | null = null;
  if (anyInjuryTrue) {
    mergedInjuries = true;
  } else if (anyInjuryFalse && !anyInjuryTrue) {
    // False only if every non-null member states false (and at least one stated false).
    mergedInjuries = false;
  } else if (anyInjuryNull) {
    mergedInjuries = null;
  }

  const mergedLocation = primary.location;
  const peopleCountNote =
    members.length > 1 && maxPeopleCount !== null
      ? `corroborated across ${peopleCountReporters} ${
          peopleCountReporters === 1 ? "report" : "reports"
        }`
      : null;

  const injuryDetailJoined =
    mergedInjuries === true && injuryDetails.length > 0
      ? injuryDetails.join("; ").slice(0, 300)
      : null;

  return {
    primary_report_id: primary.id,
    member_report_ids: members.map((m) => m.id),
    primary_masked_text: primary.maskedText,
    language: primary.language,
    location:
      mergedLocation && normalizeLocation(mergedLocation).length > 0
        ? mergedLocation
        : null,
    urgency: highestUrgency,
    priority_score: Math.max(0, Math.min(100, Math.round(maxScore))),
    people_count: maxPeopleCount,
    people_count_note: peopleCountNote,
    injuries: mergedInjuries,
    injury_detail: injuryDetailJoined,
    resources_needed: Array.from(resourceSet),
    confidence: primary.confidence,
    receivedAt: latestIso,
    verificationOutcomeConflict: hasVerifiedMember && hasUnverifiedMember,
    hasNeedsVerificationMember,
  };
}
