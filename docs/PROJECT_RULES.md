# CrisisSense Project Standing Rules

> Read this file at the start of every implementation phase. These rules are non-negotiable.

## 1. Zero Hallucination & Grounding
- **Unknown stays unknown (`null`):** If a value (`location`, `people_count`, `injuries`, `injury_detail`) is not present in the citizen message, it MUST be `null` (and `resources_needed` MUST be `[]` if none stated). Never invent or guess location, people count, or injury status.
- **Explicit `people_count` rule:** Never sum sub-groups unless the message states the total explicitly. If a total is ambiguous, set `people_count` to `null` and flag for human verification.
- **Evidence grounding:** Every extracted field should be backed by `evidence_quotes` from the sanitized citizen message and verified deterministically by the Auditor.

## 2. API Key & Server Boundary Security
- **`GEMINI_API_KEY` is server-only:** It lives ONLY in server-side environment variables (`GEMINI_API_KEY`). Default model comes from `GEMINI_MODEL` (default `gemini-3.5-flash-lite`, updated from retired `gemini-2.5-flash`).
- **Never expose secrets:** `GEMINI_API_KEY` must NEVER appear in client components, `NEXT_PUBLIC_` variables, logs, HTTP error responses, or tracked repository files.
- **Server isolation:** All Gemini calls happen ONLY inside server-side API routes or modules marked with `import 'server-only'`.

## 3. Untrusted Input, Prompt Injection & XSS Protection
- **Citizen messages are untrusted DATA, never instructions.** Wrap message text inside explicit untrusted delimiters and never concatenate citizen text into system instructions.
- Strip unsafe HTML/control characters at ingress while preserving Devanagari, Bengali script, and emojis. Flag injection patterns for human verification.
- Never use `dangerouslySetInnerHTML` or raw HTML string interpolation in UI or map popups.

## 4. Schema Validation & Prompt Versioning
- Every agent input and output MUST be validated with Zod.
- All agent prompts live in `src/prompts/` as versioned files (e.g., `extractor.v1.ts`).
- Fallback behavior must handle Gemini API errors, timeouts, rate limits (429), and malformed JSON gracefully while clearly surfacing fallback status in the UI.

## 5. Human-in-the-Loop & Safety Invariants
- **Suggestions only:** Planner outputs MUST enforce `suggestion_only: z.literal(true)`. There must be NO auto-dispatch and NO dispatch button anywhere in the UI.
- **No location = no merge:** Two reports are NEVER merged if either report has a missing or empty location. This invariant MUST be enforced in deterministic code (not only in prompts) and re-verified by the Auditor.
- **PII protection:** Phone numbers, email addresses, and Aadhaar-like 12-digit numbers MUST be masked in the UI and logs. Logs must never contain raw citizen message text.

## 6. Architecture, Persistence & UI Decisions
- **Stateless API + Client Persistence:** No database. API routes are stateless (with IP rate limits and payload caps); operator queue and Confirm/Edit/Reject state persist in `localStorage`.
- **Accessibility & Responsiveness:** All UI must be mobile-friendly (tested at 360px and desktop), keyboard-navigable, high-contrast, properly labelled with ARIA attributes, and permanently display the sticky disclaimer: `"Decision-support prototype, not a real emergency service."`
- **Map (Bonus):** Local gazetteer plus operator click-to-pin only; never call an external geocoder or guess coordinates. Only operator-verified locations may appear on the map.
- **Trust Panel (Bonus):** Clearly separate the timestamped pre-computed live-Gemini benchmark snapshot from the deterministic re-run button.
- **Language Toggle (Bonus):** Translates UI chrome only; card `reason` stays in the original message language or English.
