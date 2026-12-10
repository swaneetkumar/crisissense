import {
  PlannerOutputSchema,
  type PlannerInput,
  type PlannerModelClusterOutput,
  type PlannerMode,
  type PlannerOutput,
  type PlannerResourceCategory,
  type SuggestedTeam,
} from "@/schemas/agents";
import type { Urgency } from "@/schemas/common";

export const CAPABILITY_TEAM_NAMES: Record<PlannerResourceCategory, string> = {
  medical: "Medical / Ambulance Team",
  water_rescue: "Swift-Water Rescue Boat Team",
  rescue_team: "Urban / Flood Rescue Squad",
  shelter: "Evacuation and Shelter Support",
  relief_supplies: "Relief Supplies (food and drinking water)",
  assessment: "Assessment Team: confirm needs",
} as const;

export const LIFE_SAFETY_ORDER: Record<PlannerResourceCategory, number> = {
  medical: 1,
  water_rescue: 2,
  rescue_team: 3,
  shelter: 4,
  relief_supplies: 5,
  assessment: 6,
} as const;

const URGENCY_RANK: Record<Urgency, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const FLOOD_TRAP_CUE_PATTERN =
  /\b(?:fase(?:\s+hue)?|fasa|phanse(?:\s+hue)?|trapped|water\s+rising|rising\s+water|paani\s+bhar|pani\s+bhar|jol\s+dhukche|jol\s+dhukeche|floodwater|flooded)\b/i;

const EXPLICIT_UNIT_COUNT_PATTERNS: Record<PlannerResourceCategory, RegExp | null> =
  {
    medical:
      /\b(\d+|ek|one|do|dui|two|teen|tin|three|char|four|panch|five)\s+(?:ambulances?|medical\s+teams?|doctors?)\b/i,
    water_rescue:
      /\b(\d+|ek|one|do|dui|two|teen|tin|three|char|four|panch|five)\s+(?:boats?|naav|nauka|dingh(?:y|ies))\b/i,
    rescue_team:
      /\b(\d+|ek|one|do|dui|two|teen|tin|three|char|four|panch|five)\s+(?:rescue\s+teams?|squads?|teams?)\b/i,
    shelter: null,
    relief_supplies: null,
    assessment: null,
  };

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
  five: 5,
};

function parseExplicitUnitCount(raw: string): number | null {
  const lower = raw.toLowerCase();
  if (/^\d+$/.test(lower)) {
    const num = Number.parseInt(lower, 10);
    return Number.isFinite(num) && num > 0 && num <= 20 ? num : null;
  }
  return NUMBER_WORDS[lower] ?? null;
}

function deriveExplicitSuggestedUnit(
  category: PlannerResourceCategory,
  cluster: PlannerInput
): string | null {
  const pattern = EXPLICIT_UNIT_COUNT_PATTERNS[category];
  if (pattern) {
    for (const msg of cluster.maskedTexts) {
      const match = pattern.exec(msg);
      if (match?.[1]) {
        const count = parseExplicitUnitCount(match[1]);
        if (count !== null) {
          if (category === "water_rescue") {
            return `${count} ${count === 1 ? "boat" : "boats"}`;
          }
          if (category === "medical") {
            return `${count} ${count === 1 ? "ambulance" : "ambulances"}`;
          }
          return `${count} ${count === 1 ? "team" : "teams"}`;
        }
      }
    }
  }

  // Deterministic rule: "one boat per stated group" only when boat is requested
  // AND people_count is explicitly known.
  if (
    category === "water_rescue" &&
    cluster.resources_needed.includes("boat") &&
    cluster.people_count !== null
  ) {
    return "1 boat";
  }

  return null;
}

/**
 * Returns true if `suggestedUnits` is strictly supported by explicit text in
 * the cluster or the deterministic "one boat per stated group" rule.
 */
export function isAllowedSuggestedUnit(
  category: PlannerResourceCategory,
  suggestedUnits: string | null,
  cluster: PlannerInput
): boolean {
  if (suggestedUnits === null) {
    return true;
  }
  const allowedUnit = deriveExplicitSuggestedUnit(category, cluster);
  return allowedUnit !== null && allowedUnit === suggestedUnits;
}

export interface VerificationBlockerEvaluation {
  requires_verification_first: boolean;
  verification_blockers: string[];
}

/**
 * Deterministically derives human-readable verification blockers from cluster
 * fields and triage verification flags.
 */
export function evaluateVerificationBlockers(
  cluster: PlannerInput
): VerificationBlockerEvaluation {
  const blockers: string[] = [];
  const lowerReasons = cluster.source_reasons.map((r) => r.toLowerCase());

  if (!cluster.location || cluster.location.trim().length === 0) {
    blockers.push("Location missing: confirm the location first");
  }

  // Once the human operator confirms or edits a cluster with a valid location,
  // pre-confirmation review flags are resolved.
  if (
    cluster.verification_status === "confirmed" ||
    cluster.verification_status === "edited"
  ) {
    return {
      requires_verification_first: blockers.length > 0,
      verification_blockers: blockers,
    };
  }

  if (
    cluster.dedupe_decision === "possible_duplicate" ||
    lowerReasons.some((r) => r.includes("possible duplicate"))
  ) {
    blockers.push("Possible duplicate: confirm the match first");
  }

  if (
    cluster.extraction_mode === "fallback" ||
    lowerReasons.some((r) => r.includes("rule-based fallback"))
  ) {
    blockers.push("Rule-based fallback result: review the details");
  }

  if (lowerReasons.some((r) => r.includes("injection"))) {
    blockers.push("Prompt injection signal: verify authenticity first");
  }

  if (lowerReasons.some((r) => r.includes("disagreement"))) {
    blockers.push("Prioritizer disagreement: confirm urgency tier first");
  }

  if (
    lowerReasons.some(
      (r) => r.includes("auditor") || r.includes("merged with unverified")
    )
  ) {
    blockers.push("Audit flag: verify extracted details first");
  }

  if (lowerReasons.some((r) => r.includes("low confidence"))) {
    blockers.push("Low extraction confidence: verify report first");
  }

  if (lowerReasons.some((r) => r.includes("missing critical"))) {
    blockers.push("Missing critical information: confirm count/needs first");
  }

  if (
    cluster.verification_status === "needs_verification" &&
    blockers.length === 0
  ) {
    blockers.push("Report flagged for verification: confirm details first");
  }

  const uniqueBlockers = Array.from(new Set(blockers));
  return {
    requires_verification_first: uniqueBlockers.length > 0,
    verification_blockers: uniqueBlockers,
  };
}

/**
 * Deterministically maps a cluster's cleaned fields to supported capability
 * categories in life-safety order.
 */
export function resolveExpectedCategories(
  cluster: PlannerInput
): PlannerResourceCategory[] {
  if (cluster.verification_status === "rejected") {
    return [];
  }

  const categories = new Set<PlannerResourceCategory>();
  const joinedText = cluster.maskedTexts.join(" ");

  if (
    cluster.injuries === true ||
    cluster.resources_needed.includes("ambulance") ||
    cluster.resources_needed.includes("medical")
  ) {
    categories.add("medical");
  }

  if (
    cluster.resources_needed.includes("boat") ||
    FLOOD_TRAP_CUE_PATTERN.test(joinedText)
  ) {
    categories.add("water_rescue");
  }

  if (cluster.resources_needed.includes("rescue_team")) {
    categories.add("rescue_team");
  }

  if (cluster.resources_needed.includes("shelter")) {
    categories.add("shelter");
  }

  if (
    cluster.resources_needed.includes("food") ||
    cluster.resources_needed.includes("water")
  ) {
    categories.add("relief_supplies");
  }

  if (
    cluster.resources_needed.includes("other") ||
    (categories.size === 0 &&
      (cluster.urgency === "high" || cluster.urgency === "critical"))
  ) {
    categories.add("assessment");
  }

  return Array.from(categories).sort(
    (a, b) => LIFE_SAFETY_ORDER[a] - LIFE_SAFETY_ORDER[b]
  );
}

function buildTemplatedRationale(
  category: PlannerResourceCategory,
  cluster: PlannerInput,
  requiresVerificationFirst: boolean
): string {
  const locText = cluster.location ?? "location unknown";
  const countText =
    cluster.people_count !== null
      ? `${cluster.people_count} ${cluster.people_count === 1 ? "person" : "people"} reported`
      : "people count unknown";

  let core: string;
  switch (category) {
    case "medical": {
      const detail = cluster.injury_detail
        ? ` (${cluster.injury_detail})`
        : "";
      core = `Medical/ambulance support suggested for ${locText}; ${countText}${detail}.`;
      break;
    }
    case "water_rescue":
      core = `Boat/water rescue suggested for flood-trapped report at ${locText}; ${countText}.`;
      break;
    case "rescue_team":
      core = `Flood rescue squad suggested at ${locText}; ${countText}.`;
      break;
    case "shelter":
      core = `Shelter and evacuation support suggested for ${locText}; ${countText}.`;
      break;
    case "relief_supplies":
      core = `Food/water relief supplies suggested for ${locText}; ${countText}.`;
      break;
    case "assessment":
      core = `Field assessment suggested to confirm specific needs at ${locText}; ${countText}.`;
      break;
  }

  const full = requiresVerificationFirst ? `${core} (after verification)` : core;
  return full.length > 400 ? `${full.slice(0, 397)}...` : full;
}

function buildDeterministicChecklist(
  cluster: PlannerInput,
  blockers: readonly string[]
): string[] {
  const items: string[] = [];

  if (!cluster.location) {
    items.push("Confirm exact landmark/address with caller before mobilizing.");
  } else {
    items.push(`Confirm exact access point near ${cluster.location}.`);
  }

  if (cluster.people_count === null) {
    items.push("Verify number of affected people on site.");
  }

  if (cluster.injuries === null) {
    items.push("Check whether anyone is injured or needs medical aid.");
  } else if (cluster.injuries === true) {
    items.push("Verify injury severity and ambulance access route.");
  }

  for (const blocker of blockers) {
    if (items.length >= 5) break;
    const concise = blocker.slice(0, 200);
    if (!items.includes(concise)) {
      items.push(concise);
    }
  }

  if (items.length < 2) {
    items.push("Treat as suggestion only; confirm unit availability locally.");
  }

  return items.slice(0, 5);
}

/**
 * Sorts active clusters deterministically by urgency tier descending, then
 * priority_score descending.
 */
export function sortClustersForPlanning(
  clusters: readonly PlannerInput[]
): PlannerInput[] {
  return clusters
    .filter((c) => c.verification_status !== "rejected")
    .slice()
    .sort((a, b) => {
      const urgDiff = URGENCY_RANK[b.urgency] - URGENCY_RANK[a.urgency];
      if (urgDiff !== 0) return urgDiff;
      return b.priority_score - a.priority_score;
    });
}

/**
 * Builds the deterministic capability-matrix response plan for a single cluster.
 */
export function buildDeterministicClusterPlan(
  cluster: PlannerInput,
  fallbackReason: string | null = null
): PlannerOutput {
  const categories = resolveExpectedCategories(cluster);
  const { requires_verification_first, verification_blockers } =
    evaluateVerificationBlockers(cluster);

  const suggested_teams: SuggestedTeam[] = categories.map((category, idx) => ({
    priority_order: idx + 1,
    team_name: CAPABILITY_TEAM_NAMES[category],
    resource_category: category,
    suggested_units: deriveExplicitSuggestedUnit(category, cluster),
    rationale: buildTemplatedRationale(
      category,
      cluster,
      requires_verification_first
    ),
  }));

  return PlannerOutputSchema.parse({
    clusterId: cluster.clusterId,
    suggestion_only: true,
    suggested_teams,
    operator_checklist: buildDeterministicChecklist(
      cluster,
      verification_blockers
    ),
    requires_verification_first,
    verification_blockers,
    planner_mode: "fallback",
    fallback_reason: fallbackReason,
  });
}

/**
 * Builds deterministic response plans for a batch of active clusters (used
 * directly by fallback paths and browser recomputation).
 */
export function buildDeterministicBatchPlan(
  clusters: readonly PlannerInput[],
  fallbackReason: string | null = null
): PlannerOutput[] {
  return sortClustersForPlanning(clusters).map((cluster) =>
    buildDeterministicClusterPlan(cluster, fallbackReason)
  );
}

export interface CleanedPlanValidationResult {
  plan: PlannerOutput;
  droppedTeamsCount: number;
  droppedUnitsCount: number;
}

/**
 * Validates and cleans a candidate model cluster plan against the deterministic
 * capability matrix:
 * - Drops unsupported teams and invented quantities
 * - Restores required deterministic teams in strict life-safety order
 * - Enforces people_count unknown note and verification blockers
 * - Hardcodes suggestion_only: true AFTER validation
 */
export function validateAndCleanClusterPlan(
  cluster: PlannerInput,
  candidate: PlannerModelClusterOutput | null,
  plannerMode: PlannerMode,
  fallbackReason: string | null
): CleanedPlanValidationResult {
  const expectedCategories = resolveExpectedCategories(cluster);
  const expectedSet = new Set(expectedCategories);
  const { requires_verification_first, verification_blockers } =
    evaluateVerificationBlockers(cluster);

  if (!candidate) {
    return {
      plan: buildDeterministicClusterPlan(cluster, fallbackReason),
      droppedTeamsCount: 0,
      droppedUnitsCount: 0,
    };
  }

  let droppedTeamsCount = 0;
  let droppedUnitsCount = 0;
  const acceptedByCategory = new Map<
    PlannerResourceCategory,
    { rationale: string; suggested_units: string | null }
  >();

  for (const modelTeam of candidate.suggested_teams) {
    if (!expectedSet.has(modelTeam.resource_category)) {
      droppedTeamsCount += 1;
      continue;
    }
    if (acceptedByCategory.has(modelTeam.resource_category)) {
      continue;
    }

    const expectedUnit = deriveExplicitSuggestedUnit(
      modelTeam.resource_category,
      cluster
    );
    let safeUnit = expectedUnit;
    const rawUnit = modelTeam.suggested_units ?? null;
    if (rawUnit !== null) {
      if (
        expectedUnit !== null &&
        rawUnit.toLowerCase().trim() === expectedUnit.toLowerCase().trim()
      ) {
        safeUnit = expectedUnit;
      } else {
        droppedUnitsCount += 1;
        safeUnit = expectedUnit;
      }
    }

    let safeRationale = modelTeam.rationale.trim();
    if (
      cluster.location === null &&
      /\b(?:kolkata|salt lake|behala|howrah|garia|dum dum|tollygunge|sealdah|park street)\b/i.test(
        safeRationale
      )
    ) {
      // Drop rationale that injects a specific location when cluster location is unknown.
      safeRationale = buildTemplatedRationale(
        modelTeam.resource_category,
        cluster,
        requires_verification_first
      );
    }

    if (
      cluster.people_count === null &&
      !/people count unknown/i.test(safeRationale)
    ) {
      safeRationale = `${safeRationale} (people count unknown)`.slice(0, 400);
    }

    if (
      requires_verification_first &&
      !/after verification/i.test(safeRationale)
    ) {
      safeRationale = `${safeRationale} (after verification)`.slice(0, 400);
    }

    acceptedByCategory.set(modelTeam.resource_category, {
      rationale: safeRationale,
      suggested_units: safeUnit,
    });
  }

  const cleanedTeams: SuggestedTeam[] = expectedCategories.map(
    (category, idx) => {
      const fromModel = acceptedByCategory.get(category);
      return {
        priority_order: idx + 1,
        team_name: CAPABILITY_TEAM_NAMES[category],
        resource_category: category,
        suggested_units:
          fromModel?.suggested_units ??
          deriveExplicitSuggestedUnit(category, cluster),
        rationale:
          fromModel?.rationale ??
          buildTemplatedRationale(
            category,
            cluster,
            requires_verification_first
          ),
      };
    }
  );

  const checklistCandidates = candidate.operator_checklist
    .map((item) => item.trim())
    .filter((item) => {
      if (item.length === 0) return false;
      if (
        cluster.location === null &&
        /\b(?:kolkata|salt lake|behala|howrah|garia|dum dum|tollygunge|sealdah|park street)\b/i.test(
          item
        )
      ) {
        return false;
      }
      return true;
    })
    .map((item) => (item.length > 200 ? item.slice(0, 197) + "..." : item))
    .slice(0, 5);

  const finalChecklist =
    checklistCandidates.length > 0
      ? checklistCandidates
      : buildDeterministicChecklist(cluster, verification_blockers);

  const plan = PlannerOutputSchema.parse({
    clusterId: cluster.clusterId,
    suggestion_only: true,
    suggested_teams: cleanedTeams,
    operator_checklist: finalChecklist,
    requires_verification_first,
    verification_blockers,
    planner_mode: plannerMode,
    fallback_reason: plannerMode === "fallback" ? fallbackReason : null,
  });

  return {
    plan,
    droppedTeamsCount,
    droppedUnitsCount,
  };
}
