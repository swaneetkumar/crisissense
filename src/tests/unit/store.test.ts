// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  STORAGE_KEY,
  applyTriageResponseToReports,
  clearStoredState,
  confirmReport,
  editReport,
  getEffectiveFields,
  getVerifiedLocations,
  groupAndSortReports,
  loadStoredState,
  parseOperatorEditForm,
  rejectReport,
  restoreReport,
  saveStoredState,
  toExistingClusterSummaries,
  triageItemToStoredReport,
  unmergeClusterReport,
  type StoredReport,
} from "@/lib/store";

function makeReport(overrides: Partial<StoredReport> & { id: string }): StoredReport {
  const baseExtraction = overrides.ai_snapshot ??
    overrides.extraction ?? {
      messageId: "550e8400-e29b-41d4-a716-446655440000",
      language: "english" as const,
      location: "Behala",
      people_count: 2,
      injuries: false,
      injury_detail: null,
      resources_needed: [],
      urgency: "medium" as const,
      confidence: 0.85,
      reason: "Test reason",
      evidence_quotes: [],
      extraction_mode: "gemini" as const,
      fallback_reason: null,
    };

  return {
    maskedText: "help at Behala",
    receivedAt: "2026-12-05T01:00:00.000Z",
    ai_snapshot: baseExtraction,
    extraction: baseExtraction,
    prioritization: null,
    audit: null,
    final_urgency: null,
    operator_overrides: null,
    verification_status: "pending",
    previous_verification_status: null,
    verification_reasons: [],
    event_log: [{ at: "2026-12-05T01:00:00.000Z", action: "Triaged", detail: "Initial" }],
    source: "gemini",
    fallback_reason: null,
    error: null,
    errorCode: null,
    promptVersion: "extractor.v1",
    model: "gemini-3.5-flash-lite",
    piiRedactedCount: 0,
    injectionSignals: [],
    cluster_id: overrides.id,
    member_report_ids: [overrides.id],
    members: [],
    merged: false,
    dedupe: null,
    dedupe_decision: "new_cluster",
    possible_duplicate_of: null,
    possible_duplicate_reason: null,
    people_count_note: null,
    cluster_audit_notes: [],
    ...overrides,
  };
}

describe("store", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("handles empty or corrupted localStorage without throwing", () => {
    expect(loadStoredState().reports).toEqual([]);

    window.localStorage.setItem(STORAGE_KEY, "{corrupted-json!!!");
    expect(loadStoredState().reports).toEqual([]);

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 99, reports: "bad" })
    );
    expect(loadStoredState().reports).toEqual([]);
  });

  it("saves, loads, and clears reports safely", () => {
    const report = makeReport({ id: "r-1", maskedText: "Water rising at Dum Dum" });
    saveStoredState({
      version: 4,
      reports: [report],
      lastRunSummary: null,
    });

    const loaded = loadStoredState();
    expect(loaded.reports).toHaveLength(1);
    expect(loaded.reports[0]?.maskedText).toBe("Water rising at Dum Dum");

    clearStoredState();
    expect(loadStoredState().reports).toEqual([]);
  });

  it("computes initial needs_verification vs pending status on arrival", () => {
    const flagged = triageItemToStoredReport(
      {
        messageId: "550e8400-e29b-41d4-a716-446655440001",
        maskedText: "help!!!",
        piiRedactedCount: 0,
        injectionSignals: [],
        extraction: {
          messageId: "550e8400-e29b-41d4-a716-446655440001",
          language: "english",
          location: null,
          people_count: null,
          injuries: null,
          injury_detail: null,
          resources_needed: [],
          urgency: "medium",
          confidence: 0.25,
          reason: "Vague",
          evidence_quotes: [],
          extraction_mode: "gemini",
          fallback_reason: null,
        },
      },
      {
        model: "gemini-3.5-flash-lite",
        promptVersion: "extractor.v1",
        receivedAt: "2026-12-05T01:00:00.000Z",
      }
    );
    expect(flagged.verification_status).toBe("needs_verification");
    expect(flagged.verification_reasons.length).toBeGreaterThan(0);

    const clean = triageItemToStoredReport(
      {
        messageId: "550e8400-e29b-41d4-a716-446655440002",
        maskedText: "Ambulance chahiye, 1 aadmi bleeding, Garia more",
        piiRedactedCount: 0,
        injectionSignals: [],
        extraction: {
          messageId: "550e8400-e29b-41d4-a716-446655440002",
          language: "hindi",
          location: "Garia more",
          people_count: 1,
          injuries: true,
          injury_detail: "bleeding",
          resources_needed: ["ambulance"],
          urgency: "critical",
          confidence: 0.95,
          reason: "Bleeding patient at Garia more",
          evidence_quotes: [{ field: "location", quote: "Garia more" }],
          extraction_mode: "gemini",
          fallback_reason: null,
        },
      },
      {
        model: "gemini-3.5-flash-lite",
        promptVersion: "extractor.v1",
        receivedAt: "2026-12-05T01:00:00.000Z",
      }
    );
    expect(clean.verification_status).toBe("pending");
  });

  it("supports confirm, edit (preserving ai_snapshot), reject, and restore transitions", () => {
    const initial = makeReport({
      id: "r-tx",
      verification_status: "needs_verification",
    });

    const confirmed = confirmReport(initial, "2026-12-05T01:01:00.000Z");
    expect(confirmed.verification_status).toBe("confirmed");
    expect(confirmed.event_log.at(-1)?.action).toBe("Operator confirmed");

    const edited = editReport(
      confirmed,
      {
        location: "New Town",
        people_count: 5,
        injuries: true,
        injury_detail: "fracture",
        resources_needed: ["boat", "medical"],
        urgency: "critical",
      },
      "2026-12-05T01:02:00.000Z"
    );
    expect(edited.verification_status).toBe("edited");
    expect(edited.ai_snapshot?.location).toBe("Behala");
    expect(edited.ai_snapshot?.people_count).toBe(2);
    expect(getEffectiveFields(edited)?.location).toBe("New Town");
    expect(getEffectiveFields(edited)?.urgency).toBe("critical");

    const rejected = rejectReport(edited, "2026-12-05T01:03:00.000Z");
    expect(rejected.verification_status).toBe("rejected");
    expect(rejected.previous_verification_status).toBe("edited");

    const restored = restoreReport(rejected, "2026-12-05T01:04:00.000Z");
    expect(restored.verification_status).toBe("edited");
    expect(restored.previous_verification_status).toBeNull();
  });

  it("getVerifiedLocations includes only confirmed/edited reports with non-null location", () => {
    const rPending = makeReport({ id: "p", verification_status: "pending" });
    const rNeeds = makeReport({ id: "n", verification_status: "needs_verification" });
    const rRejected = makeReport({ id: "r", verification_status: "rejected" });
    const rConfirmedNoLoc = makeReport({
      id: "cn",
      verification_status: "confirmed",
      ai_snapshot: { ...makeReport({ id: "x" }).ai_snapshot!, location: null },
    });
    const rConfirmed = makeReport({ id: "c", verification_status: "confirmed" });
    const rEdited = editReport(makeReport({ id: "e" }), {
      location: "Salt Lake",
      people_count: null,
      injuries: null,
      injury_detail: null,
      resources_needed: [],
      urgency: "high",
    });

    const verified = getVerifiedLocations([
      rPending,
      rNeeds,
      rRejected,
      rConfirmedNoLoc,
      rConfirmed,
      rEdited,
    ]);
    expect(verified.map((v) => v.report.id)).toEqual(["c", "e"]);
  });

  it("validates edit form: blank fields become null and invalid numbers are rejected", () => {
    const validBlank = parseOperatorEditForm({
      location: "   ",
      people_count: "",
      injuries: "unknown",
      injury_detail: "",
      resources_needed: [],
      urgency: "low",
    });
    expect(validBlank.success).toBe(true);
    if (validBlank.success) {
      expect(validBlank.data.location).toBeNull();
      expect(validBlank.data.people_count).toBeNull();
      expect(validBlank.data.injuries).toBeNull();
      expect(validBlank.data.injury_detail).toBeNull();
    }

    for (const invalidCount of ["0", "-3", "abc", "2.5"]) {
      const bad = parseOperatorEditForm({
        location: "Behala",
        people_count: invalidCount,
        injuries: "unknown",
        injury_detail: "",
        resources_needed: [],
        urgency: "medium",
      });
      expect(bad.success).toBe(false);
    }
  });

  it("groups by effective urgency, sorts properly, and excludes rejected reports from active counts", () => {
    const base = makeReport({ id: "base" }).ai_snapshot!;
    const rLowConf = makeReport({
      id: "high-low-conf",
      receivedAt: "2026-12-05T03:00:00.000Z",
      ai_snapshot: { ...base, urgency: "high", confidence: 0.7 },
    });
    const rHighConfOlder = makeReport({
      id: "high-older",
      receivedAt: "2026-12-05T01:00:00.000Z",
      ai_snapshot: { ...base, urgency: "high", confidence: 0.9 },
    });
    const rHighConfNewer = makeReport({
      id: "high-newer",
      receivedAt: "2026-12-05T02:00:00.000Z",
      ai_snapshot: { ...base, urgency: "high", confidence: 0.9 },
    });
    const rRejected = makeReport({
      id: "rejected-1",
      verification_status: "rejected",
      ai_snapshot: { ...base, urgency: "critical", confidence: 0.99 },
    });

    const grouped = groupAndSortReports([
      rLowConf,
      rHighConfOlder,
      rHighConfNewer,
      rRejected,
    ]);

    expect(grouped.byUrgency.high.map((r) => r.id)).toEqual([
      "high-newer",
      "high-older",
      "high-low-conf",
    ]);
    expect(grouped.counts.critical).toBe(0);
    expect(grouped.counts.high).toBe(3);
    expect(grouped.counts.rejected).toBe(1);
    expect(grouped.counts.total).toBe(3);
  });

  it("sorts within an urgency tier by priority_score descending and uses cleaned extraction", () => {
    const base = makeReport({ id: "base" }).ai_snapshot!;
    const rawSnapshot = {
      ...base,
      location: "Kolkata",
      resources_needed: ["ambulance" as const, "medical" as const],
      urgency: "high" as const,
    };
    const cleaned = {
      ...rawSnapshot,
      location: null,
      resources_needed: ["ambulance" as const],
    };

    const storedFromPipeline = triageItemToStoredReport(
      {
        messageId: "550e8400-e29b-41d4-a716-446655440901",
        maskedText: "Ambulance chahiye",
        piiRedactedCount: 0,
        injectionSignals: [],
        raw_extraction: rawSnapshot,
        extraction: cleaned,
        prioritization: {
          messageId: "550e8400-e29b-41d4-a716-446655440901",
          urgency: "high",
          priority_score: 55,
          priority_factors: ["Critical rescue resource requested (+10)"],
          priority_reason: "Ambulance requested.",
          suspected_prank_or_injection: false,
          prioritizer_mode: "gemini",
          fallback_reason: null,
          disagreement_flagged: false,
        },
        audit: {
          messageId: "550e8400-e29b-41d4-a716-446655440901",
          verdict: "fail",
          hallucination_flags: ["HALLUCINATED_LOCATION", "UNGROUNDED_RESOURCE"],
          quarantined_fields: ["location", "resources_needed"],
          quarantine_details: [
            {
              field: "location",
              removed_value: "Kolkata",
              reason: "Location 'Kolkata' removed: not found in message",
            },
            {
              field: "resources_needed",
              removed_value: "medical",
              reason: "Resource 'medical' removed: no supporting words in the message",
            },
          ],
          invariant_violations: [],
          needs_human_verification: true,
          verification_reasons: ["Auditor quarantined ungrounded fields"],
          audit_notes: "Quarantined ungrounded fields.",
          auditor_mode: "rules_only",
          fallback_reason: null,
        },
        final_urgency: "high",
      },
      {
        model: "gemini-3.5-flash-lite",
        promptVersion: "extractor.v1",
        receivedAt: "2026-12-05T01:00:00.000Z",
      }
    );

    expect(storedFromPipeline.ai_snapshot?.location).toBe("Kolkata");
    expect(getEffectiveFields(storedFromPipeline)?.location).toBeNull();
    expect(getEffectiveFields(storedFromPipeline)?.resources_needed).toEqual([
      "ambulance",
    ]);
    expect(storedFromPipeline.verification_status).toBe("needs_verification");
    expect(storedFromPipeline.verification_reasons).toContain(
      "Auditor quarantined ungrounded fields"
    );

    const higherScore = makeReport({
      id: "high-score",
      ai_snapshot: { ...base, urgency: "high", confidence: 0.7 },
      extraction: { ...base, urgency: "high", confidence: 0.7 },
      prioritization: {
        messageId: "550e8400-e29b-41d4-a716-446655440902",
        urgency: "high",
        priority_score: 72,
        priority_factors: ["Injuries reported (+30)"],
        priority_reason: "Higher score.",
        suspected_prank_or_injection: false,
        prioritizer_mode: "gemini",
        fallback_reason: null,
        disagreement_flagged: false,
      },
      final_urgency: "high",
    });

    const grouped = groupAndSortReports([storedFromPipeline, higherScore]);
    expect(grouped.byUrgency.high.map((r) => r.id)).toEqual([
      "high-score",
      "550e8400-e29b-41d4-a716-446655440901",
    ]);
  });

  it("merges duplicate batches (max people_count, union resources, verification conflict), unmerges cleanly, excludes rejected from summaries, and does not auto-merge on edit", () => {
    const id1 = "550e8400-e29b-41d4-a716-446655441101";
    const id2 = "550e8400-e29b-41d4-a716-446655441102";

    const firstBatch = applyTriageResponseToReports([], {
      promptVersion: "extractor.v1",
      model: "gemini-3.5-flash-lite",
      fallback_used: false,
      summary: { gemini: 1, fallback: 0 },
      results: [
        {
          messageId: id1,
          maskedText: "3 log fase Behala chowrasta need water",
          piiRedactedCount: 0,
          injectionSignals: [],
          extraction: {
            messageId: id1,
            language: "hindi",
            location: "Behala chowrasta",
            people_count: 3,
            injuries: null,
            injury_detail: null,
            resources_needed: ["water"],
            urgency: "high",
            confidence: 0.95,
            reason: "3 trapped at Behala chowrasta.",
            evidence_quotes: [{ field: "location", quote: "Behala chowrasta" }],
            extraction_mode: "gemini",
            fallback_reason: null,
          },
          dedupe: {
            messageId: id1,
            decision: "new_cluster",
            target_cluster_id: null,
            matched_on_location: null,
            similarity_score: 0,
            location_similarity: 0,
            merge_blocked_reason: null,
            dedupe_reason: "First report.",
            deduper_mode: "deterministic",
            fallback_reason: null,
          },
        },
      ],
    });

    // Confirm first report, then edit an unrelated report to ensure edit never auto-merges
    const confirmedFirst = confirmReport(firstBatch.reports[0]!);
    const otherEdited = editReport(makeReport({ id: "other-1" }), {
      location: "Behala chowrasta",
      people_count: 1,
      injuries: false,
      injury_detail: null,
      resources_needed: [],
      urgency: "medium",
    });
    expect([confirmedFirst, otherEdited]).toHaveLength(2);

    // Rejected reports are excluded from toExistingClusterSummaries
    const rejectedReport = rejectReport(makeReport({ id: "rej-1" }));
    const summaries = toExistingClusterSummaries([confirmedFirst, rejectedReport]);
    expect(summaries.map((s) => s.cluster_id)).toEqual([id1]);

    // Now triage second matching report -> merges into confirmedFirst and triggers verification conflict
    const afterMerge = applyTriageResponseToReports([confirmedFirst], {
      promptVersion: "extractor.v1",
      model: "gemini-3.5-flash-lite",
      fallback_used: false,
      summary: { gemini: 1, fallback: 0 },
      results: [
        {
          messageId: id2,
          maskedText: "2 log at Behala chourasta need boat",
          piiRedactedCount: 0,
          injectionSignals: [],
          extraction: {
            messageId: id2,
            language: "hindi",
            location: "Behala chourasta",
            people_count: 2,
            injuries: null,
            injury_detail: null,
            resources_needed: ["boat"],
            urgency: "critical",
            confidence: 0.85,
            reason: "2 stranded at Behala chourasta.",
            evidence_quotes: [{ field: "location", quote: "Behala chourasta" }],
            extraction_mode: "gemini",
            fallback_reason: null,
          },
          dedupe: {
            messageId: id2,
            decision: "merged",
            target_cluster_id: id1,
            matched_on_location: "Behala chowrasta",
            similarity_score: 0.9,
            location_similarity: 1,
            merge_blocked_reason: null,
            dedupe_reason: "Matched Behala chowrasta.",
            deduper_mode: "deterministic",
            fallback_reason: null,
          },
        },
      ],
    });

    expect(afterMerge.reports).toHaveLength(1);
    const mergedCard = afterMerge.reports[0]!;
    expect(mergedCard.merged).toBe(true);
    expect(mergedCard.member_report_ids).toEqual([id1, id2]);
    expect(mergedCard.people_count_note).toBe("corroborated across 2 reports");
    expect(getEffectiveFields(mergedCard)?.people_count).toBe(3); // max, not sum 5
    expect(getEffectiveFields(mergedCard)?.urgency).toBe("critical");
    expect(getEffectiveFields(mergedCard)?.resources_needed).toEqual([
      "water",
      "boat",
    ]);
    // Verified + unverified merge requires verification again
    expect(mergedCard.verification_status).toBe("needs_verification");
    expect(mergedCard.verification_reasons).toContain(
      "Verified report merged with unverified report"
    );

    const groupedMerged = groupAndSortReports(afterMerge.reports);
    expect(groupedMerged.counts.total).toBe(1);
    expect(groupedMerged.counts.merged).toBe(1);

    // Unmerge restores both individual reports with event log entries
    const unmerged = unmergeClusterReport(afterMerge.reports, id1);
    expect(unmerged).toHaveLength(2);
    expect(unmerged.every((r) => !r.merged)).toBe(true);
    expect(unmerged[0]?.event_log.at(-1)?.action).toBe("Operator unmerged");
  });
});
