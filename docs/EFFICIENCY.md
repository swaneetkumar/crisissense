# CrisisSense Efficiency & Cost Measurement Report

All measurements in this document are derived from the actual source code, Next.js build artifacts, and the checked-in `data/eval-results.json` evaluation snapshot. No timings or quotas are fabricated.

---

## 1. Per-Message & Batch Gemini Call Budget

CrisisSense separates deterministic safety/grounding logic from bounded server-side LLM calls in [`src/lib/gemini.ts`](../src/lib/gemini.ts), [`src/agents/pipeline.ts`](../src/agents/pipeline.ts), and [`src/lib/budget.ts`](../src/lib/budget.ts):

| Stage | Max Gemini Calls | Deterministic Gates That Skip the LLM Entirely | Source |
| --- | --- | --- | --- |
| **Extractor** | `1` per message | `FORCE_FALLBACK=true`, missing `GEMINI_API_KEY` (`GEMINI_NO_KEY`), or global RPM cap (`GLOBAL_QUOTA_SOFT_CAP`) routes straight to deterministic `fallbackExtract()` | [`src/agents/extractor.ts`](../src/agents/extractor.ts), [`src/lib/fallback.ts`](../src/lib/fallback.ts) |
| **Prioritizer + Auditor** | **`<= 2` combined** per message via `createMessageLlmBudget(2)` (`1` Prioritizer + `<= 1` Auditor semantic check) | Prioritizer skips LLM on `FORCE_FALLBACK`, missing key, quota cap, or exhausted budget. **Auditor skips Gemini** (`auditor_mode: "rules_only"`) whenever deterministic Grounder flags/quarantines issues OR on routine `low`/`medium` reports lacking negation cues (`NEGATION_CUE_PATTERN`). Post-quarantine priority recomputation (`recomputePriorityAfterQuarantine`) and injection low-clamps never call Gemini. | [`src/agents/pipeline.ts`](../src/agents/pipeline.ts), [`src/agents/prioritizer.ts`](../src/agents/prioritizer.ts), [`src/agents/auditor.ts`](../src/agents/auditor.ts), [`src/lib/budget.ts`](../src/lib/budget.ts) |
| **Deduper** | **`0`** for clear/blocked pairs; **`<= 1` gray-zone call** per candidate across active clusters (stops on first `merged` or `possible_duplicate`) | `canAttemptMerge()` blocks `null`, whitespace, `"unknown"`, and `< 3`-char locations (`NO_LOCATION_EVIDENCE`); distinctive-token requirement, landmark-number mismatch, and incompatible resource conflict gates block without calling Gemini; strong matches (`composite >= 0.85 && locationSim >= 0.80`) merge deterministically. | [`src/agents/deduper.ts`](../src/agents/deduper.ts), [`src/lib/normalize.ts`](../src/lib/normalize.ts), [`src/lib/similarity.ts`](../src/lib/similarity.ts) |
| **Planner** | **`1` batched call** across all active clusters (`MAX_LLM_PLAN_CLUSTERS = 25`), **never** 1 call per cluster | Empty active cluster lists, rejected reports, `FORCE_FALLBACK`, or quota/missing-key conditions execute purely through the deterministic capability matrix (`capabilities.ts`). Client-side verification actions (`Confirm`/`Edit`/`Reject`/`Restore`/`Unmerge`) call `POST /api/plan` (`<= 50` clusters) and fall back cleanly to in-browser deterministic planning on any network error. | [`src/agents/planner.ts`](../src/agents/planner.ts), [`src/lib/capabilities.ts`](../src/lib/capabilities.ts), [`src/app/api/plan/route.ts`](../src/app/api/plan/route.ts) |

**Design Budget Summary:** Per-message extraction + prioritization + audit uses at most **3** Gemini stages (`1 + <=2`), Deduper adds at most **1** optional gray-zone call when ambiguous location similarity matches exist, and Planner adds **1 batched call per batch/replan** rather than scaling linearly per cluster.

---

## 2. Concurrency, Timeouts, Retries & Rate Limits

| Control | Value in Code | Behavior |
| --- | --- | --- |
| Triage batch concurrency | `PIPELINE_CONCURRENCY = 2` ([`src/app/api/triage/route.ts`](../src/app/api/triage/route.ts)) | Limits parallel in-flight pipelines per POST request (max `25` messages, `1,000` chars/message, `64 KB` body cap). |
| Per-request Gemini timeout | `DEFAULT_TIMEOUT_MS = 15000` (`GEMINI_TIMEOUT_MS`) | Enforced via `Promise.race` + abort signal in [`src/lib/gemini.ts`](../src/lib/gemini.ts). |
| Transient retry policy | At most **1 retry** after `1000 ms` (`DEFAULT_RETRY_DELAY_MS`) | Retries **only** on upstream HTTP `503` / `NETWORK` errors; **zero retries** on `429 RATE_LIMITED`, `TIMEOUT`, `INVALID_JSON`, `MISSING_KEY`, or `GLOBAL_CAP` (each immediately triggers rule-based fallback). |
| Per-IP endpoint limiters | `20` requests / `60,000 ms` (`429` + `Retry-After`) | Applied per instance across `/api/triage`, `/api/plan`, and `/api/eval` ([`src/lib/rate-limit.ts`](../src/lib/rate-limit.ts)). |
| Global Gemini soft cap | `DEFAULT_GLOBAL_RPM = 60` (`GEMINI_GLOBAL_RPM`) | Per-instance cap checked before every Gemini SDK call; once hit, agents fall back immediately with `GLOBAL_QUOTA_SOFT_CAP`. |

---

## 3. Observed Metrics from `data/eval-results.json` & Telemetry

- **Checked-in Live Run (`data/eval-results.json`):**
  - Timestamp: `2026-12-10T04:56:55.494Z` | Mode: `live` | Model: `gemini-3.5-flash-lite` | Dataset: `40` messages (sequential CLI runner throttled via `EVAL_DELAY_MS`, default `6000 ms`).
  - **Gemini vs. Fallback Share:** **`40 / 40` (`100.0%`)** Gemini, **`0 / 40` (`0.0%`)** fallback (`fallback_breakdown: {}`).
  - **Auditor Reduction of Ungrounded Outputs:** Before Auditor `5 / 97` (`5.15%`, 5 resource hallucinations) → After Auditor **`0 / 91` (`0.0%`)**; urgency exact accuracy rose from `67.5%` (`27/40`) → **`80.0%` (`32/40`)** (`100.0%` within 1 tier, `0` under-triages).
  - **Duplicate & Planner Efficiency:** `3 / 3` expected duplicate pairs merged (`0` wrong merges, `0` missing-location merges) yielding `37` final clusters queued into 1 batched Planner pass (`39 / 39` supported teams, `0` invented units).
- **Offline Replay & Deterministic Modes:**
  - `npm run eval -- --mode deterministic` (`FORCE_FALLBACK=true` path) and `Simulate Night` **Replay mode** (the default simulation setting) perform **zero** Gemini API calls (`0%` LLM cost).
- **Latency Disclosure (Not Fabricated):**
  - `data/eval-results.json` and `EvalResultsSchema` do **not** persist per-message or p50/p95 aggregate benchmark latency fields, so no benchmark latency table is claimed here.
  - At runtime, [`src/lib/gemini.ts`](../src/lib/gemini.ts) records `attemptStartMs = Date.now()` around every SDK request and emits per-call `latencyMs` in structured JSON logs (`gemini_structured_success` / `gemini_structured_failure`) without logging message text or keys.

---

## 4. Next.js Production Bundle & Dynamic Map Code-Splitting

Measured directly from the production `npm run build` (`Next.js 16.5.0 --webpack`) output under `.next/server/app/index.html` and `.next/static`:

- **App Router Routes Compiled:** `/`, `/_not-found` (static), `/api/eval`, `/api/health`, `/api/plan`, `/api/triage` (dynamic Node.js API handlers). *(Note: Next.js 16.5 CLI build output reports route render modes without a per-route First Load JS column, so asset payloads were measured directly from `.next/static` and `.next/server/app/index.html`.)*
- **Initial `/` Route Asset Payload:**
  - Total initial JS linked in HTML: `946.37 KB` uncompressed across 10 chunks (including `app/page-*.js` at `108.17 KB`, React/Next runtime, polyfills, and UI components).
  - Total initial CSS linked in HTML: `46.57 KB` uncompressed (`css/*.css`).
  - **Total initial `/` JS + CSS:** `992.94 KB` raw (**`261.72 KB` gzipped**).
- **Verified Lazy Loading of Leaflet & OpenStreetMap (`TriageConsole.tsx`):**
  - [`src/components/TriageConsole.tsx`](../src/components/TriageConsole.tsx) imports [`src/components/VerifiedIncidentMap.tsx`](../src/components/VerifiedIncidentMap.tsx) strictly via `next/dynamic(..., { ssr: false })`.
  - Scanning `.next/server/app/index.html` confirms **zero** Leaflet scripts, CSS, or OpenStreetMap strings are bundled into initial `/` HTML.
  - Leaflet (`1.9.4`) and its styles reside exclusively in separate dynamic chunks (`144.96 KB` JS + `24.66 KB` JS + `10.92 KB` CSS = **`180.54 KB` raw / `51.21 KB` gzipped**), downloaded only if an operator opens the **Map** tab.

---

## 5. Honest Operational Trade-offs

- **Multi-Agent Safety vs. Free-Tier Quota Consumption:** Using up to 3 specialized Gemini calls per message (`Extractor` + `Prioritizer` + conditional `Auditor`, plus optional `Deduper` and batched `Planner`) provides independent schema validation and grounding checks over a single prompt, **at the trade-off of higher quota usage under burst load**. Submitting a full 25-message burst on a free-tier key (`~15 RPM`) triggers `429 RATE_LIMITED` once RPM limits saturate. CrisisSense handles this intentionally without retry amplification (failing straight to deterministic rule-based mode + showing the yellow fallback banner) and defaults `Simulate Night` to zero-cost recorded replay.
- **Stateless Serverless vs. Multi-Instance Rate Limits:** Keeping zero database dependencies allows instant deployment on Vercel free tiers with sub-minute cold setups, at the trade-off that in-memory IP rate limiters (`20 req/min`) and `GEMINI_GLOBAL_RPM` apply per warm lambda instance rather than globally across autoscaled nodes.
