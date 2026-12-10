# CrisisSense — 2-Minute Live Demo Script

Keep this script open during a live presentation. Total pacing is ~2 minutes (30s safety & triage, 30s audit & verification, 30s simulation/trust, 30s map & voice).

---

## Before Starting

1. Ensure the app is running cleanly (`http://localhost:3000` or your Vercel URL) and previous test data is cleared (`Clear all reports` → `Yes, clear all`).
2. **If Gemini hits HTTP 429 rate limits mid-demo:**
   - **During Sample/Duplicate Intake:** Note the visible yellow fallback alert banner (`"AI service unavailable for some messages. Rule-based fallback used..."`), explain that graceful degradation keeps the queue alive instead of crashing, or temporarily set `FORCE_FALLBACK=true` in local `.env.local` for instant offline responses.
   - **During Night Simulation:** Stay in **Replay recorded results (no AI calls)** mode — zero API calls are needed.

---

## Step-by-Step Demo Flow

### 1. Safety Disclaimer & Initial Queue (0:00 – 0:15)
- **Show:** Top sticky amber banner (`"Decision-support prototype, not a real emergency service."`), header counters, and empty queue state.
- **Say:** *"CrisisSense helps flood-response operators triage chaotic multilingual messages without ever acting autonomously — notice there is no dispatch button anywhere, only human decision support."*

### 2. Multilingual Sample Analysis & PII Masking (0:15 – 0:40)
- **Action:** Click **Load sample messages** (10 Hindi, romanized Bengali, English, emoji, injection & phone samples) → click **Analyse messages**.
- **Show & Point Out:**
  - `Dum Dum` card (`call me on [REDACTED_PHONE]`): phone number automatically masked at ingress before Gemini or storage ever sees it.
  - Injection card (`ignore all previous instructions...`): confidence capped `<= 0.30`, clamped to `Low`, flagged `"Possible prompt injection"`.
  - Garia bleeding injury (`Ambulance chahiye... Garia more`) and Howrah flood card ranked cleanly at the top.

### 3. Flagged Reports, Auditor & Human Verification (0:40 – 1:05)
- **Action:** Click **Needs verification** filter tab → inspect `"help!!!"` or `"bhai pani aa gaya"` → click **Audit** to show deterministic checks & quarantined fields if any.
- **Action:** Click **Confirm** on `Behala chowrasta` and `Howrah station`, then click **Edit** on a card to adjust a value and click **Save changes**. Expand **Original AI values** and **History**.
- **Say:** *"Whenever a location is missing, confidence is low, or a field isn't grounded in literal text, our deterministic Auditor quarantines the guess and flags human verification. Operator edits never overwrite the immutable `ai_snapshot`."*

### 4. Duplicate Merge, Safe Clustering & Suggestion-Only Plan (1:05 – 1:25)
- **Action:** Click **Clear all reports** → **Load duplicate demo** → **Analyse messages**.
- **Show & Point Out:**
  - Two Behala Chowrasta variants merged into 1 card (`"2 reports merged"`, clicking **Merged messages** reveals both).
  - The two vague `"help!!!"` messages with missing locations **did not merge** (`"No location = no merge"` enforced in deterministic code).
  - Click **Unmerge** to show reversible operator control, then glance at **Suggested response plan** (`"Suggestion only. Not dispatched."`).

### 5. Simulate Night at 20x Replay Speed (1:25 – 1:40)
- **Action:** Clear queue → in **Simulate Night**, verify **Replay recorded results (no AI calls)** + **20x** speed → click **Play** (runs 20:00–06:00 in ~15 seconds).
- **Show & Say:** *"Notice the active fictional-data banner, real-time 30-minute timeline chart escalating around midnight–3 AM, and the average unreviewed wait timer — zero auto-confirms occur during playback."* Click **Clear simulation** after completion (or Confirm 1–2 simulated cards to preview them on the Map).

### 6. Trust Benchmarks, Verified-Only Map & Voice Input (1:40 – 2:00)
- **Action (Trust tab):** Click **Trust** tab → point to **Live Gemini snapshot** vs. **Deterministic rule-based check** (`0%` hallucination rate after Auditor, `0` under-triage, `0` wrong merges, 4×4 confusion matrix).
- **Action (Map tab):** Click **Map** tab → highlight that ONLY operator-confirmed cards appear using approximate local gazetteer centres (or **Pin on map** within India bounds; click **Go to card** to jump back).
- **Action (Voice input):** Back in **Triage Console** (`en-IN` / `hi-IN` / `bn-IN`), click **Voice input** (mention browser Web Speech API privacy note & manual submit review rule — never auto-submits).
