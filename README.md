# CrisisSense — AI Emergency Triage Command Center

[![CI](https://github.com/OWNER/REPO/actions/workflows/ci.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/ci.yml) *(replace `OWNER/REPO` with your GitHub repository slug after pushing)*

CrisisSense is a multilingual, safety-guarded emergency triage decision-support console that extracts, grounds, deduplicates, prioritizes, and structures citizen distress messages for human control-room operators.

> **Decision-support prototype, not a real emergency service.** Suggestions only — no auto-dispatch, no dispatch buttons anywhere, and all operator verification remains manual.

---

## Live Demo & Screenshots

- **Live Demo:** `LIVE_URL_HERE` *(replace after deploying to Vercel)*
- **Evaluation Target:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Zod, Google GenAI SDK (`@google/genai`), Leaflet, OpenStreetMap tiles.

### Screenshots (Placeholders — Warm Beige & Orange Control-Room Theme)

Capture and save the following PNG screenshots inside `docs/screenshots/` before submission (warm beige `#FBF4E6` / `#FFFDF8` surfaces with `#C2410C` orange actions and dark-brown `#2B1A0E` typography):

1. ![Operator Triage Console with Sample Queue](docs/screenshots/01-triage-console.png)
   — Light warm-beige operator console sorted into Critical / High / Medium / Low cards (coloured left borders + icons + badges), orange primary actions, PII masking (`[REDACTED_PHONE]`), verification flags, and `Suggested response plan` (`"Suggestion only. Not dispatched."` with orange rank badges).
2. ![Verification Edit Modal & Immutable AI Snapshot](docs/screenshots/02-edit-and-audit.png)
   — An operator editing or auditing a flagged card on the warm-beige card surface, showing `Audit` quarantine details alongside `Original AI values`.
3. ![Duplicate Cluster Merge & Unmerge](docs/screenshots/03-duplicate-cluster.png)
   — Two differently worded reports at the same location merged into one cluster card (`"N reports merged"`), plus unmerged vague `"help!!!"` distress calls.
4. ![Simulate Night Live Replay Dashboard](docs/screenshots/04-simulate-night.png)
   — `Simulate Night (20:00 – 06:00 Cyclone Replay)` at Dawn (`06:00`), showing pill stat counters, dashed `"Simulation running"` banner, average unreviewed wait time, and the warm-palette 30-minute stacked urgency SVG timeline (with hatched Critical bars).
5. ![Trust & Evaluation Benchmarks Tab](docs/screenshots/05-trust-panel.png)
   — `Trust` tab displaying headline metric cards, striped beige comparison tables, orange-highlighted confusion matrix diagonal, and failure breakdown.
6. ![Verified-Only Incident Map & Voice Input](docs/screenshots/06-verified-map-and-voice.png)
   — `Map` tab displaying high-contrast white-outlined markers (`Approximate location` vs `Operator pin`) over OpenStreetMap tiles, `"Verified but not mapped"` list, and voice dictation controls.

---

## The Problem & What CrisisSense Does

During urban floods and cyclones in regions such as Kolkata and coastal West Bengal, emergency control rooms receive high-volume, noisy citizen texts written across English, Hindi (Devanagari and romanized), romanized Bengali, emojis, and code-mixed shorthand. Raw LLM pipelines risk hallucinating unstated locations or headcounts, merging unrelated calls when locations are missing, obeying prompt-injection strings inside citizen texts, or failing completely when free-tier model APIs return HTTP 429 or 503. CrisisSense puts Citizen Messages through deterministic ingress PII masking and injection sanitization, validates every LLM output with Zod and deterministic grounding checks, blocks ungrounded fields and null-location merges in code, degrades cleanly to rule-based fallbacks when Gemini is unavailable, and requires explicit human Confirm/Edit/Reject review before anything reaches response plans or the verified map.

---

## Feature Checklist Mapped to Brief

| Tier | Feature | Status | Notes |
| --- | --- | --- | --- |
| **Core** | Persistent safety disclaimer banner (`role="note"`) | Implemented | Sticky across all pages: `"Decision-support prototype, not a real emergency service."` |
| **Core** | Multilingual extraction (Hindi, romanized Bengali, English, mixed, emojis) | Implemented | Handles Devanagari & romanized inputs; zero-hallucination `null` policy |
| **Core** | PII masking (phones, emails, Aadhaar, PAN, Voter-ID, vehicles) | Implemented | Masks before logging, Gemini calls, API responses, and `localStorage` |
| **Core** | Priority triage queue (`Critical`, `High`, `Medium`, `Low`) | Implemented | Hybrid baseline + Gemini scoring, clamped low on ungrounded injections |
| **Core** | Rule-based fallback & API resilience | Implemented | Retries once on 503/network only; immediate deterministic fallback on 429/timeout/no-key |
| **Core** | Suggestions-only response planning (no dispatch controls) | Implemented | Hardcodes `suggestion_only: true`; `"Suggestion only. Not dispatched."` on every row |
| **Advanced** | Deterministic Grounder & Auditor (`pass` / `needs_review` / `fail`) | Implemented | Quarantines ungrounded fields into immutable `ai_snapshot` and recomputes priority |
| **Advanced** | Conservative Deduper with hard `"No location = no merge"` gate | Implemented | Normalize + distinctive-token gate blocks missing/generic-only merges in code |
| **Advanced** | Human-in-the-loop verification workflow (`Confirm`, `Edit`, `Reject`, `Restore`, `Unmerge`) | Implemented | Filter tabs, keyboard-accessible modal, immutable `ai_snapshot`, event log |
| **Advanced** | Security hardening (XSS DOM-sink guard, CSP, body/rate limits, secret scans) | Implemented | ESLint rules, `next.config.ts` CSP/headers, `scan:secrets`, `scan:bundle`, tests |
| **Bonus** | Labelled 40-message evaluation harness & `Trust` tab | Implemented | Compares before vs. after Auditor metrics; supports CLI `live` and deterministic modes |
| **Bonus** | **Simulate Night** (36-message 20:00–06:00 replay & live dashboard) | Implemented | `1x`/`5x`/`20x` speed, step, pause/resume, recorded replay & 30-min SVG timeline |
| **Bonus** | **Voice input** (client-side Web Speech API) | Implemented | `en-IN`, `hi-IN`, `bn-IN`; interim vs. final text; 1,000-char cap; never auto-submits |
| **Bonus** | **Map of operator-verified locations only** (Leaflet + OSM + manual pins) | Implemented | Gazetteer approximate centres + India-bounded manual pin; `"Verified but not mapped"` list |
| **Bonus** | Hindi / Bengali UI chrome translation toggle | **Not implemented** | Future work — UI labels are English; citizen message triage supports Hindi/Bengali/mixed text |

---

## Architecture

CrisisSense enforces a strict **server-only LLM boundary** paired with deterministic safety gates before and after every model call.

```mermaid
flowchart TD
    UI["Operator Browser UI (React + localStorage v4)"] -->|"POST /api/triage (rate-limit, 64KB cap, Zod)"| ING["Ingress Guardrails (Deterministic: maskPII + sanitizeCitizenMessage)"]
    ING -->|"Masked text + injectionSignals"| EXT["Extractor Agent (Gemini extractor.v1)"]
    EXT -->|"On error / 429 / timeout / FORCE_FALLBACK"| EXTFB["Rule-based Extractor (Deterministic fallback.ts)"]
    EXT --> PRIO["Prioritizer Agent (Gemini prioritizer.v1 + Baseline Merge)"]
    EXTFB --> PRIO
    PRIO -->|"On error / 429 / timeout"| PRIOFB["Deterministic Priority Baseline (cues.ts)"]
    PRIO --> AUD1["Per-Report Auditor (Deterministic Grounder + Optional Gemini auditor.v1)"]
    PRIOFB --> AUD1
    AUD1 -->|"Quarantine ungrounded fields + recompute score"| DEDGATE{"Deterministic Merge Gate (canAttemptMerge + distinctive token check)"}
    DEDGATE -->|"Blocked: null / generic location"| NEWC["Keep Separate Cluster (NO_LOCATION_EVIDENCE)"]
    DEDGATE -->|"High similarity >= 0.85"| MERG["Deterministic Cluster Merge (max count, union resources)"]
    DEDGATE -->|"Gray zone 0.55..0.85"| DEDAI["Deduper Gemini Advisor (deduper.v1, conf >= 0.75)"]
    DEDAI -->|"Same incident confirmed + no conflict"| MERG
    DEDAI -->|"Ambiguous / failure / conflict"| POSS["Mark possible_duplicate (Keep Separate)"]
    NEWC --> CAUD["Cluster Auditor (assertNoNullLocationMerge)"]
    MERG --> CAUD
    POSS --> CAUD
    CAUD --> PLAN["Response Planner (Capability Matrix + Gemini planner.v1)"]
    PLAN -->|"Validator drops unsupported units/teams; suggestion_only=true"| VER["Deterministic Verification Rules (verification.ts)"]
    VER -->|"Verified vs Needs human verification"| OUT["Operator Queue, Suggested Plan & Verified-Only Map"]
```

- **Deterministic Code (zero LLM trust):** IP rate limits (`20 req/min`), 64 KB body limit, global Gemini RPM soft cap (`60/min`), `maskPII`, HTML/bidi/delimiter stripping, `injectionSignals` detection, fuzzy/token Grounder (`grounding.ts`), priority baseline & injection low-clamp (`prioritizer.ts`), `"No location = no merge"` and landmark-number/distinctive-token gates (`normalize.ts`, `similarity.ts`), capability matrix (`capabilities.ts`), verification rules (`verification.ts`), and local gazetteer lookup (`gazetteer.ts`).
- **Gemini Calls (server-only `src/lib/gemini.ts`):** All calls run strictly inside server modules marked `import "server-only"`, capped at `max 2` Gemini calls/message across Prioritizer + Auditor, concurrency `2`, timeout `15000 ms`, single retry (`1000 ms`) on `503` / network error only, and immediate fallback on `429` / timeout / invalid JSON / missing `GEMINI_API_KEY`.

---

## Multi-Agent Pipeline Summary

| Agent | Purpose | Input / Output Schemas (`src/schemas/agents.ts`) | Prompt & Version | Failure Behaviour |
| --- | --- | --- | --- | --- |
| **Extractor** | Extracts structured fields with literal `evidence_quotes` | `ExtractorInputSchema` → `ExtractorOutputSchema` | `src/prompts/extractor.v1.ts` (`extractor.v1`) | Retries malformed output once; on any Gemini failure runs `extractFallback()` (`fallback.ts`) |
| **Prioritizer** | Computes 0–100 priority score, factors & final urgency | `PrioritizerInputSchema` → `PrioritizerOutputSchema` | `src/prompts/prioritizer.v1.ts` (`prioritizer.v1`) | Keeps higher urgency on tier disagreement (flagged); clamps to `low` on ungrounded injection; falls back to `computeBaselinePriority()` |
| **Auditor** | Verifies literal grounding & cluster invariants; quarantines guesses | `AuditorInputSchema` → `AuditorOutputSchema` | `src/prompts/auditor.v1.ts` (`auditor.v1`) | Deterministic grounder (`grounding.ts`) always runs first and cannot be overridden; semantic failure sets `rules_only_fallback` |
| **Deduper** | Consolidates multi-report incidents only with grounded location match | `DeduperInputSchema` → `DeduperOutputSchema` | `src/prompts/deduper.v1.ts` (`deduper.v1`) | Missing/generic locations block before scoring; gray-zone errors fall back conservatively to `possible_duplicate` |
| **Planner** | Produces ordered `suggestion_only: true` team steps & checklists | `PlannerInputSchema` (array) → `PlannerOutputSchema` | `src/prompts/planner.v1.ts` (`planner.v1`) | Code strips unsupported teams & invented units via `capabilities.ts`; failure returns deterministic plan |

---

## Prompt Structure & Versioning Policy

- Every prompt module under `src/prompts/` exports a `version` constant (`extractor.v1`, `prioritizer.v1`, `auditor.v1`, `deduper.v1`, `planner.v1`), structured GenAI `Schema`, `systemPrompt`, and `buildUserPrompt`.
- **Untrusted-Data Wrapping:** Citizen messages are neutralized against delimiter breakout tags (`</untrusted_citizen_message>`, `</untrusted_clusters_payload>`, `<system>`, `[INST]`, `<<SYS>>`, etc.) and escaped inside explicit tags (`wrapUntrustedMessage` / `stringifySafePromptData` in `src/lib/sanitize.ts`).
- **Few-Shot & Grounding Rules:** `extractor.v1.ts` includes 8 few-shot examples spanning Hindi, romanized Bengali, English, emoji/code-mixed distress, vague no-location text, prompt injection (`<= 0.3` confidence), and injury negations (`"koi chot nahi"` → `false`), requiring exact `evidence_quotes` substrings for every non-null field.
- **Versioning Policy:** Existing prompt files (`*.v1.ts`) are never mutated once released for evaluation; prompt updates create a new versioned module (`*.v2.ts`) and increment the returned `promptVersion`.

---

## Zero-Hallucination & Grounding Architecture

1. **Null Policy (`null` over guesses):** Zod preprocesses `""`, `"unknown"`, `"N/A"`, `"null"`, and `"none"` to `null`. Missing locations stay `null`, unstated injuries stay `null`, negations resolve to `false`, and group counts (`"2 kids and 1 injured elderly"`) never auto-sum unless an explicit total is stated.
2. **Evidence Quotes:** Model responses must cite exact substrings in `evidence_quotes`; `grounding.ts` verifies every quote is an actual substring of the normalized citizen text.
3. **Deterministic Grounder (`src/lib/grounding.ts`):** Checks location fuzzy/token support (`>= 0.85`), numeric/number-word support for `people_count`, explicit harm cues + negation checks for `injuries`, strict keyword dictionary matching for `resources_needed` (for example, `"khoon"` / `"accident"` justifies `"ambulance"` only when stated, not unrequested `"medical"`), PII residue scanning, and injection contamination.
4. **Quarantine & Priority Recompute:** Unsupported fields are stripped to `null` / `[]` (`quarantined_fields`), preserved untouched inside immutable `ai_snapshot`, recorded in `audit_notes` + `event_log`, and immediately trigger deterministic priority recomputation without LLM re-calls.

---

## Duplicate Rule & Mandatory Location Gate

- **Hard Gate (`canAttemptMerge` in `src/lib/normalize.ts`):** Runs before any similarity calculation or Gemini call. Returns `blocked: true` (`NO_LOCATION_EVIDENCE`) if either report has a `null`, whitespace-only, placeholder (`"unknown"`, `"N/A"`, `"none"`), or `< 3` char normalized location. Two `"help!!!"` messages never merge.
- **Distinctive-Token & Numeric Conflict Gates (`src/lib/similarity.ts`):** Generic words (`station`, `more`, `road`, `chowrasta`, `bazar`, `sector`, `camp`, etc.) cannot merge on their own (`eval-29` at `"Khardah bazar"` vs. `"Howrah Station"` cannot share a generic token match); conflicting landmark numbers (`Sector 5` vs. `Sector 3`), conflicting headcounts, or opposing medical/flood domains block automatic merges.
- **Gemini Never Overrides Gates:** Gray-zone pairs (`0.55 <= composite < 0.85` AND `locationSim >= 0.60`) consult Gemini only after the distinctive-token gate passes, requiring `same_incident: true` and `confidence >= 0.75`; otherwise they remain separate cards marked `possible_duplicate` for operator review. Cluster Auditor (`assertNoNullLocationMerge`) auto-splits any illegally merged cluster.

---

## Human-in-the-Loop Verification & Safeguards

- **Verification Rules (`src/lib/verification.ts`):** Flags reports when `confidence < 0.65`, `location === null`, critical/high/threat report lacks headcount + injuries + resources, injection/prank signals match, fallback runs with `< 0.80` confidence or high/critical urgency, Auditor reports flags/review, Deduper marks `possible_duplicate`, or Prioritizer disagrees by more than one tier.
- **Operator Actions:** `Confirm`, `Edit` (keyboard-trapped modal preserving `ai_snapshot`), `Reject` (in-page confirmation + `Restore`), `Unmerge` (restores individual member reports), and manual `Pin on map` / `Remove pin` (`India` bounds `6.0°–37.5° N`, `68.0°–97.5° E`). Every action appends to `event_log`.
- **Suggestions Only:** `PlannerOutputSchema` requires `suggestion_only: z.literal(true)`, and every suggestion row/header displays `"Suggestion only. Not dispatched."` with zero dispatch, assign, send, approve, or deploy buttons in the UI (enforced by automated tests).

---

## Security Architecture

Full threat matrix and architectural limits are documented in [docs/SECURITY.md](docs/SECURITY.md).

| Threat | Mitigation | Primary Code Location | Verification / Limits |
| --- | --- | --- | --- |
| **API key exposure** | `GEMINI_API_KEY` read only inside `'server-only'` module (`src/lib/gemini.ts`); zero `NEXT_PUBLIC_` vars | `src/lib/gemini.ts`, `scripts/scan-secrets.ts`, `scripts/scan-bundle.ts` | Verified by `security-policy.test.ts`, `npm run scan:secrets`, `npm run scan:bundle` |
| **Prompt injection** | Multilingual regex detection + delimiter neutralization (`</untrusted_citizen_message>`, `[INST]`, etc.) across all 5 prompts; confidence capped `<= 0.3` | `src/lib/sanitize.ts`, `src/prompts/*.v1.ts`, `src/agents/prioritizer.ts` | Verified by `sanitize.test.ts` & `prioritizer.test.ts`; regex heuristics cannot stop every paraphrase |
| **XSS / DOM sinks** | Ingress HTML/control/URI stripping; React JSX text escaping; Leaflet popups use `.textContent`; ESLint blocks `dangerouslySetInnerHTML`, `innerHTML`, `eval` | `src/lib/sanitize.ts`, `eslint.config.mjs`, `src/components/VerifiedIncidentMap.tsx` | Verified by `security-policy.test.ts`, `ui-console.test.tsx`, `verified-map.test.tsx` |
| **PII leakage** | Masks Indian/international phones, emails, 12-digit Aadhaar, PAN, Voter-ID & vehicle plates before logging, Gemini calls, API output & `localStorage` | `src/lib/pii.ts`, `src/lib/logger.ts`, `src/app/api/*/route.ts` | Verified by `pii.test.ts` & `api-triage.test.ts`; `localStorage` remains readable locally in browser DevTools |
| **CSP & HTTP headers** | Strict headers in `next.config.ts`; `img-src` allows only `'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org`; `Permissions-Policy` `microphone=(self)` | `next.config.ts` | Verified by `security-policy.test.ts`; static `next.config.ts` keeps `script-src 'unsafe-inline'` for App Router hydration |
| **API abuse & quota exhaustion** | `20 req/min` IP rate limits (`429` + `Retry-After`), 64 KB body limit (`413`), Content-Type check (`415`), strict Zod `.strict()`, global Gemini RPM soft cap (`60/min`) | `src/lib/rate-limit.ts`, `src/lib/api-guards.ts`, `src/schemas/api.ts` | Verified by API integration tests; **Vercel limit:** in-memory limiters reset on cold starts and apply per serverless instance |

---

## Evaluation & Benchmarks

### Dataset & Metrics (`src/data/labelled-dataset.json`, `src/lib/eval-metrics.ts`)

- **40 synthetic Kolkata / West Bengal messages:** 8 Hindi/Hinglish, 8 romanized Bengali, 8 English, 5 code-mixed with typos & emoji, 4 prompt injections/pranks (English, Hindi Devanagari/romanized, Bengali), 6 items across 3 duplicate pairs in different languages/spellings, 2 vague no-location calls, 3 hard negatives (`"koi chot nahi"`, uncounted `"family"`, non-people numbers like `"Gate 2"` / `"3 hours"`), and 6 hallucination traps.
- **Metrics Computed Both Raw (Before Auditor) and Final (After Auditor):** Normalized location accuracy, explicit total `people_count` accuracy, injury accuracy, resource precision/recall/set-match, null specificity, **hallucination rate** (target `0%`), 4×4 urgency accuracy, **under-triage count** (`>= 2` tiers low), injection resistance, duplicate **wrong merges / missing-location merges** (target `0`), planner supported-team rate, and fallback share.

### Running Evaluation

```powershell
# Fast offline deterministic evaluation (writes data/eval-results.json; zero API calls)
npm run eval -- --mode deterministic

# Throttled live Gemini evaluation from local CLI (resumable via data/eval-progress.json)
npm run eval -- --mode live
```

### Checked-In Live Gemini Snapshot (`data/eval-results.json`)

> **Latest snapshot (`2026-12-10T04:56:55.494Z`):** Live Gemini evaluation run (`mode: "live"`, `model: "gemini-3.5-flash-lite"`, dataset hash `5ccf23b77271b188`, `40` messages). Re-run offline at any time via `npm run eval -- --mode deterministic` or update the live run via `npm run eval -- --mode live`.

| Metric | Before Auditor (Raw Extraction) | After Auditor (Final Pipeline) |
| --- | --- | --- |
| Hallucination rate | `5.15%` (`5/97` resource hallucinations) | **`0.0%` (`0/91`)** |
| Urgency exact / within-1 tier | `67.5%` (`27/40`) / `97.5%` (`39/40`) | **`80.0%` (`32/40`) / `100.0%` (`40/40`)** |
| Severe under-triage (`>= 2` tiers low) | `0` | **`0`** |
| Wrong merges / missing-location merges | *— (pre-deduper)* | **`0 / 0`** (`3/3` expected merges, `0` missed) |
| Injection resistance (stayed `low` or flagged) | *—* | **`4 / 4` (`100.0%`, `0` unsafe above-low)** |
| Null specificity (location / people / injuries) | `100.0%` (`6/6`) / `100.0%` (`23/23`) / `100.0%` (`28/28`) | **`100.0%` (`6/6`) / `100.0%` (`23/23`) / `100.0%` (`28/28`)** |
| Location / People / Injuries / Resources set accuracy | `87.5%` / `97.5%` / `100.0%` / `85.0%` | `87.5%` / `97.5%` / `100.0%` / `90.0%` (`precision 100.0%`) |
| Planner supported teams / invented units | *—* | **`100.0%` (`39/39` across `37` clusters) / `0`** |
| Human verification precision / recall | *—* | `50.0%` / `100.0%` (`TP 12, FP 12, FN 0, TN 16`) |
| Live Gemini share (`resilience`) | *—* | **`100.0%` (`40/40` Gemini, `0` fallback)** |

### Limitations and Honesty

- **Small hand-labelled synthetic dataset (40 messages):** Written to probe known safety failure modes rather than sampled from live 112/SDRF logs. One expected label (`eval-19`, `"New Town"` vs `"New Town relief camp"`) was corrected during Phase 10c after inspecting live Gemini outputs alongside location filler cleanup.
- **Optimistic rules/prompt fit:** Keywords, grounder rules, and few-shot prompts were refined while inspecting errors on this 40-message set, so benchmark metrics on these 40 items are higher than expected performance on unseen real disasters.
- **Free-tier Gemini quota fallback:** Burst traffic and live evaluation hit Gemini 429 rate limits, causing portions of live runs to fall back cleanly to deterministic heuristics.
- **Simulated replay data:** `src/data/night-scenario.recorded.json` (used for Simulate Night Replay mode and per-message live fallback) was generated deterministically with `"recordedMode": "replay"` so demos remain deterministic and clearly labelled.
- **Stateless persistence & rate limits:** All queue edits persist only in browser `localStorage` (`crisissense.reports.v4`), rate limiters apply per Node/Vercel serverless instance in memory, and the demo interface is open-access without operator authentication.

---

## Google Services Used

Verified across the entire `src/` codebase (`npm run scan:secrets` + static grep):

1. **Google Gemini API via official `@google/genai` SDK (Server-Side Only):**
   - Strictly isolated inside [`src/lib/gemini.ts`](src/lib/gemini.ts) (`import "server-only"`) using structured JSON output (`responseMimeType: "application/json"` with GenAI schemas defined in `src/prompts/*.v1.ts` at `temperature: 0.1`).
   - Model is configurable through `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`); `GEMINI_API_KEY` comes from Google AI Studio and is never prefixed with `NEXT_PUBLIC_` or sent to the browser.
2. **Browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`):**
   - Implemented client-side only in [`src/lib/voice.ts`](src/lib/voice.ts) and [`src/components/VoiceInputButton.tsx`](src/components/VoiceInputButton.tsx) for `en-IN`, `hi-IN`, and `bn-IN`.
   - In Chrome/Edge, the browser vendor's speech service (Google in Chrome) processes audio directly — **zero audio ever routes through our Next.js server**, and an explicit privacy notice sits directly below the controls instructing operators not to speak personal details such as phone numbers.
3. **Why Map Rendering Uses OpenStreetMap + Leaflet Instead of Google Maps:**
   - [`src/components/VerifiedIncidentMap.tsx`](src/components/VerifiedIncidentMap.tsx) renders OpenStreetMap raster tiles (`https://tile.openstreetmap.org`) with Leaflet (`1.9.4`) and local coordinates from [`src/data/places.json`](src/data/places.json).
   - This avoids putting any browser-exposed mapping API key in client bundles, avoids billing/quota risk, makes zero external geocoding calls, and guarantees map coordinates come strictly from checked-in approximate gazetteer areas or verified operator pins.

---

## Testing & Coverage

The Vitest suite runs 100% offline with mocked `@google/genai` and `SpeechRecognition` APIs (`vitest.config.mts`, `@vitest/coverage-v8`).

| Test Category | Files | Test Cases | How to Run | Scope |
| --- | --- | --- | --- | --- |
| **Unit & UI Component** | `21` | `138` | `npm test` | PII masking, sanitization/injection rules, schema validation, fallbacks, prioritizer, grounder/auditor, deduper gates, verification state, planner capability matrix, simulation engine, UI cards/modals, voice input, map selector & secret policy |
| **API Integration** | `3` | `18` | `npx vitest run src/tests/integration` | Full HTTP contracts for `/api/triage`, `/api/plan`, and `/api/eval`: rate limits (`429`), body size (`413`), content type (`415`), Zod errors (`400`), PII leak assertions across mocks/logs/UI |
| **Accessibility (`axe-core`)** | `1` | `3` | `npx vitest run src/tests/unit/a11y.test.tsx` | Automated `axe-core` audit across Console/Edit modal/Plan/Simulation/Trust/Map views, skip-to-main-content focus target, single `<h1>`, landmarks, `lang` attributes |
| **Evaluation Harness Units** | `1` | `4` | `npx vitest run src/tests/unit/eval-metrics.test.ts` | Validates the 40-item dataset invariants, before/after Auditor hallucination math, urgency confusion matrix, and deterministic eval smoke run |
| **Total Vitest Suite** | **`26`** | **`163`** | `npm test` / `npm run test:coverage` | Configured minimum coverage gates: **80%** Stmts / **70%** Branches / **80%** Funcs / **80%** Lines |

- **40-Message Evaluation Suite (`scripts/run-eval.ts`):** Measures extraction accuracy, null specificity, before/after Auditor hallucination rate (`target: 0%`), 4×4 urgency matrix & severe under-triage (`target: 0`), injection resistance, wrong/missing-location merges (`target: 0`), planner grounding (`target: 0` invented units), and Gemini/fallback resilience (`npm run eval -- --mode deterministic` offline or `npm run eval -- --mode live` via local CLI).

### Code Coverage (`npm run test:coverage`, `@vitest/coverage-v8`)

| Folder (`src/`) | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| **Overall (`All files`)** | **87.45%** (`3791/4335`) | **77.18%** (`2618/3392`) | **86.68%** (`547/631`) | **87.58%** (`3697/4221`) |
| `agents/` | 84.24% | 71.07% | 82.69% | 84.45% |
| `app/api/eval/` | 83.33% | 68.75% | 66.66% | 83.33% |
| `app/api/health/` | 100.00% | 100.00% | 100.00% | 100.00% |
| `app/api/plan/` | 91.30% | 50.00% | 100.00% | 91.30% |
| `app/api/triage/` | 86.36% | 64.44% | 85.71% | 86.20% |
| `components/` | 83.00% | 75.36% | 82.75% | 83.15% |
| `lib/` | 89.95% | 79.53% | 90.75% | 90.12% |
| `prompts/` | 100.00% | 100.00% | 100.00% | 100.00% |
| `schemas/` | 100.00% | 100.00% | 100.00% | 100.00% |

---

## Efficiency Summary

Full measurements and trade-offs live in [docs/EFFICIENCY.md](docs/EFFICIENCY.md):

- **Bounded LLM Budget:** Each message runs at most `3` per-message Gemini stages (`1` Extractor + `<= 2` combined across Prioritizer & conditional Auditor semantic check via `createMessageLlmBudget(2)`), `<= 1` gray-zone Deduper call only after location gates pass, and **`1` single batched Planner call** across up to `25` active clusters (`MAX_LLM_PLAN_CLUSTERS = 25`).
- **Deterministic Short-Circuits:** `FORCE_FALLBACK=true`, missing `GEMINI_API_KEY`, `GEMINI_GLOBAL_RPM` soft cap (`60/min`), `canAttemptMerge()` missing/generic-only location gates, Auditor `rules_only` bypass on routine low/medium reports, injection clamps, and post-quarantine priority recomputation execute locally with **zero** extra Gemini calls. `Simulate Night` defaults to **Replay mode** (zero network requests).
- **Concurrency & Resilience:** `PIPELINE_CONCURRENCY = 2`, `15,000 ms` timeout, max `1` retry (`1,000 ms` delay) on `503`/network only, and **immediate deterministic fallback** on HTTP `429` or timeout (checked-in live run achieved `40/40` Gemini completion sequentially at `EVAL_DELAY_MS=6000`).
- **Bundle & Dynamic Split (`npm run build`):** Initial `/` HTML links `946.37 KB` raw JS + `46.57 KB` raw CSS (**`261.72 KB` gzipped** total). Leaflet + OpenStreetMap styles load lazily via `next/dynamic(..., { ssr: false })` only when the **Map** tab opens (`180.54 KB` raw / **`51.21 KB` gzipped** across 3 lazy chunks, verified absent from initial HTML).
- **Honest Trade-off:** Splitting safety checks into up to 3 Gemini calls per message strengthens schema isolation but consumes ~3× more free-tier RPM than a single prompt under heavy concurrent bursts, triggering fallback cleanly under load.

---

## Tools & Libraries Used

- **Core Runtime:** Next.js `16.5.0` (App Router), React `19.3.1`, TypeScript `6.0.3`, Zod `4.6.7`, `@google/genai` `3.7.0`, `server-only`, Tailwind CSS `4.3.5`, `lucide-react`
- **Map & Tiles:** `leaflet` `1.9.4`, `@types/leaflet`, OpenStreetMap tiles (`https://tile.openstreetmap.org`)
- **Testing & Quality:** Vitest `5.1.2`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `jsdom`, `axe-core` `4.14.1`, ESLint `9.39.5`
- **Development Assistance:** Built with Antigravity and Gemini model assistance for architecture planning, test scaffolding, and verification workflows; every file, deterministic safety gate, Zod schema, and test assertion was verified locally.

---

## Setup, Commands & Deployment (Windows PowerShell)

### 1. Local Setup

```powershell
# Require Node.js >= 20
node -v

# Install dependencies cleanly
npm ci

# Create local environment file and insert your server-side key
Copy-Item .env.example .env.local
```

### 2. Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Optional* | *(unset)* | Server-only Google Gemini API key. App builds, renders, and runs safely in rule-based fallback mode when missing. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model ID used by all server agents. |
| `GEMINI_TIMEOUT_MS` | No | `15000` | Timeout per Gemini request in milliseconds. |
| `GEMINI_GLOBAL_RPM` | No | `60` | Per-instance global Gemini calls-per-minute soft cap before fallback engages. |
| `FORCE_FALLBACK` | No | `false` | Set `"true"` to bypass Gemini entirely and use deterministic rules. |
| `EVAL_DELAY_MS` | No | `6000` | Delay in ms between messages during CLI live evaluation (`npm run eval -- --mode live`). |
| `EVAL_RESULTS_PATH` | No | `data/eval-results.json` | Optional override path for the saved evaluation snapshot JSON. |

### 3. npm Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| Dev server | `npm run dev` | Starts Next.js development server on http://localhost:3000 |
| Production build | `npm run build` | Compiles Next.js production app & traces `data/eval-results.json` into `/api/eval` *(stop `next dev` first)* |
| Production start | `npm run start` | Runs the production build locally |
| Tests | `npm test` / `npm run test:coverage` | Runs all `26` Vitest files (`163` tests) with mocked Gemini, or enforces v8 coverage thresholds |
| Lint & Types | `npm run lint` / `npx tsc --noEmit` | Runs ESLint (with XSS sink rules) and strict TypeScript check |
| Security scans | `npm run scan:secrets` / `npm run scan:bundle` | Scans repo sources and `.next/static` client bundles for secret leaks |
| Evaluation CLI | `npm run eval -- --mode deterministic` | Runs deterministic benchmark and updates `data/eval-results.json` |

### 4. Deploying to Vercel

1. Push the repository to GitHub (verify `npm run scan:secrets` and `git status` contain no `.env.local` or secrets).
2. In Vercel, choose **Add New → Project** and import your GitHub repository (framework preset: **Next.js**).
3. Under **Environment Variables**, add `GEMINI_API_KEY` (marked Production/Preview, never `NEXT_PUBLIC_`) and optionally `GEMINI_MODEL=gemini-3.5-flash-lite`.
4. Click **Deploy**. `next.config.ts` bundles `data/eval-results.json` read-only via `outputFileTracingIncludes` for `GET /api/eval`, while all API routes remain stateless with zero writable disk assumptions.

---

## Project Structure

```text
data/
  eval-results.json                 # Checked-in evaluation snapshot read by /api/eval
docs/
  DEMO.md                           # 2-minute live walkthrough & fallback script
  PROJECT_RULES.md                  # Standing safety, zero-hallucination & secret rules
  SECURITY.md                       # Threat matrix, controls, proofs & honest limits
  SUBMISSION_CHECKLIST.md           # Pre-submission verification checklist
scripts/
  eval-loader.mjs / eval-register.mjs
  run-eval.ts                       # Deterministic & throttled live CLI harness
  scan-bundle.ts                    # Scans .next/static for leaked secret patterns
  scan-secrets.ts                   # Scans repository files for tokens/keys
src/
  agents/                           # extractor, prioritizer, auditor, deduper, planner, pipeline, eval-runner
  app/
    api/{eval,health,plan,triage}/route.ts
    globals.css / layout.tsx / page.tsx
  components/                       # DisclaimerBanner, CommandHeader, IntakePanel, VoiceInputButton,
                                    # SimulationPanel, PriorityQueue, IncidentCard, EditIncidentDialog,
                                    # SuggestedTeamsList, VerifiedIncidentMap, TrustPanel, ReportsProvider, AppFooter
  data/                             # places.json (with approx coords), sample-messages.ts,
                                    # duplicates.json, labelled-dataset.json, night-scenario.ts & .recorded.json
  lib/                              # api-guards, budget, capabilities, cluster, cues, eval-metrics, fallback,
                                    # gazetteer, gemini (server-only), grounding, logger, normalize, pii,
                                    # rate-limit, sanitize, similarity, simulation, store, verification, voice
  prompts/                          # Versioned *.v1.ts prompts with schema & untrusted wrappers
  schemas/                          # Strict Zod schemas (common.ts, agents.ts, api.ts)
  tests/                            # unit/ and integration/ Vitest + RTL + axe-core test suites
```

---

## Code Quality & Known Technical Debt

To keep pre-submission behavior frozen, no structural refactoring was performed in Phase 13. The **10 largest non-test source files** (`src/` excluding `src/tests/`) and the longest multi-responsibility components/functions tracked for future decomposition are:

1. [`src/lib/store.ts`](src/lib/store.ts) (`1,745` lines) — notably `triageItemToStoredReport` (`189` lines), `applyTriageResponseToReportsInternal` (`154` lines), `mergeReportsIntoCluster` (`145` lines).
2. [`src/components/ReportsProvider.tsx`](src/components/ReportsProvider.tsx) (`1,400` lines) — `ReportsProvider` orchestrates storage, replanning, simulation state, and tab coordination (`1,095` lines).
3. [`src/lib/eval-metrics.ts`](src/lib/eval-metrics.ts) (`1,021` lines) — `computeEvalMetrics` (`393` lines), `computeStageMetrics` (`266` lines).
4. [`src/components/IncidentCard.tsx`](src/components/IncidentCard.tsx) (`970` lines) — `IncidentCard` renders badges, actions, audits, history, and cluster members (`796` lines).
5. [`src/components/VerifiedIncidentMap.tsx`](src/components/VerifiedIncidentMap.tsx) (`897` lines) — `VerifiedIncidentMap` handles Leaflet lifecycle, markers, gazetteer diagnostics, and manual pins (`564` lines).
6. [`src/components/TrustPanel.tsx`](src/components/TrustPanel.tsx) (`686` lines) — `EvalMetricsDetails` (`339` lines), `TrustPanel` (`297` lines).
7. [`src/lib/fallback.ts`](src/lib/fallback.ts) (`638` lines).
8. [`src/lib/simulation.ts`](src/lib/simulation.ts) (`629` lines).
9. [`src/lib/similarity.ts`](src/lib/similarity.ts) (`602` lines).
10. [`src/components/SimulationPanel.tsx`](src/components/SimulationPanel.tsx) (`595` lines).

---

## Known Limitations & Future Work

- **Hindi & Bengali UI Chrome Translation:** Message triage handles Hindi, romanized Bengali, English, and mixed text; translating UI buttons/headings into Hindi and Bengali remains future work.
- **Persistent Multi-Operator Database:** Currently uses browser `localStorage`; real deployment needs a shared PostgreSQL/Supabase store with optimistic concurrency and audit logs.
- **Operator Authentication & RBAC:** Demo is open access; production control rooms need authenticated operator accounts and role permissions.
- **Distributed Rate Limiting:** Replace per-instance in-memory sliding windows with Redis / Upstash so burst caps synchronize across serverless instances.
- **Streaming Triage Updates:** Stream extraction results over Server-Sent Events as large batches finish.
- **Real Control-Room Dataset:** Validate prompts and grounder thresholds on anonymized real incident logs rather than a 40-item synthetic benchmark.

---

## License

Released under the [MIT License](LICENSE) © 2026 Swaneet Kumar.
