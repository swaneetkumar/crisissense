# CrisisSense Pre-Submission Checklist

Verify each box manually before final evaluation submission.

## Automated Checks & Security
- [ ] `npm test` passes completely with 0 skipped/failing tests (`vitest run`).
- [ ] `npm run lint` and `npx tsc --noEmit` finish cleanly with 0 errors.
- [ ] `npm run scan:secrets` exits `0` across the workspace.
- [ ] With any dev server stopped, `npm run build` followed by `npm run scan:bundle` exits `0` (verifying zero keys or `NEXT_PUBLIC_GEMINI` strings in `.next/static`).
- [ ] `git status` confirms `.env.local`, `.env`, `node_modules/`, `.next/`, `coverage/`, and `data/eval-progress.json` are NOT staged or tracked.
- [ ] Git commit history verified free of real API keys (`GEMINI_API_KEY` exists only as `your_key_here` placeholder in `.env.example`).

## Live Evaluation & Trust Snapshot
- [ ] Stopped any concurrent dev server and ran `npm run eval -- --mode live` cleanly from local terminal to update `data/eval-results.json` with real Gemini metrics.
- [ ] Updated the Live Gemini benchmark row in `README.md` with exact numbers from your `data/eval-results.json` snapshot.
- [ ] Confirmed the **Trust** tab on the deployed app renders the live timestamped Gemini snapshot accurately AND **Re-run deterministic check** executes cleanly on Vercel serverless.

## Repository & Documentation
- [ ] Public GitHub repository created cleanly (and `LIVE_URL_HERE` updated in `README.md` after deployment).
- [ ] Added all 6 PNG screenshots under `docs/screenshots/` matching `README.md` paths.
- [ ] Verified `LICENSE` (`MIT`, `2026 Swaneet Kumar`) is committed at root.

## Deployment & Live Verification (Vercel + Mobile)
- [ ] Vercel environment variables set: `GEMINI_API_KEY` (server-side only), optional `GEMINI_MODEL=gemini-3.5-flash-lite`.
- [ ] Live Vercel URL opens cleanly on desktop **and** a real mobile phone (~360px width) without horizontal overflow.
- [ ] Persistent safety banner (`"Decision-support prototype, not a real emergency service."`) stays visible while scrolling.
- [ ] Graceful rule-based fallback verified (`FORCE_FALLBACK=true` or rate-limited run keeps UI operational with visible fallback warning banner).
- [ ] **Simulate Night** verified working end-to-end in **Replay recorded results (no AI calls)** mode at `20x`.
- [ ] Verified-only **Map** loads OpenStreetMap tiles (`© OpenStreetMap contributors`), renders only confirmed/edited cards, and allows placing/removing a manual pin.
- [ ] Practiced the 2-minute script in `docs/DEMO.md`.

## Manual Accessibility Checks to Run
- [ ] **Chrome DevTools Lighthouse Accessibility Audit** on deployed Vercel URL:
  - Desktop Accessibility score: `_____ / 100`
  - Mobile Accessibility score: `_____ / 100`
- [ ] **Keyboard-only walkthrough** (no mouse/trackpad):
  - Tab from browser chrome → activate `"Skip to main content"` link and confirm focus lands inside `<main id="main-content">`.
  - Navigate intake textarea, voice controls, `Confirm` / `Edit` modal (`Escape` returns focus to `Edit`), `Reject` in-page confirmation, tab bar (`Triage Console` / `Map` / `Trust`), and Map `"Verified but not mapped"` list cleanly with visible focus rings.
- [ ] **200% browser zoom** (both desktop and responsive `360px` viewport): confirm zero clipped buttons, no horizontal overflow on outer layout, and horizontal scroll containment on wide benchmark/confusion-matrix tables.
- [ ] **Screen-reader pass** (NVDA on Windows or VoiceOver on macOS): verify persistent safety banner (`role="note"`), single `<h1>`, landmarks (`header`, `main`, `footer`), non-colour-only urgency badges, polite `aria-live` announcements without focus stealing during Simulate Night, and `"Verified but not mapped"` / text-list map fallback.
