# CrisisSense Design System (`color-scheme: light` — Warm Beige & Orange)

Single source of truth for colors, typography, spacing, radii, shadows, and WCAG AA accessibility tokens defined in [src/app/globals.css](../src/app/globals.css) and mirrored/verified programmatically in [src/lib/theme.ts](../src/lib/theme.ts) and [src/tests/unit/theme.test.ts](../src/tests/unit/theme.test.ts).

---

## 1. Color Palette & Design Tokens

| CSS Variable (`:root`) | Tailwind Token (`@theme inline`) | Hex / Value | Usage |
| --- | --- | --- | --- |
| `--bg-page` | `--color-page` (`bg-page`) | `#FBF4E6` | Primary warm-beige page canvas & subtle inner blocks |
| `--bg-secondary` | `--color-secondary` (`bg-secondary`) | `#F5E9D3` | Secondary section bands, table headers, footer, header gradient top |
| `--bg-surface` | `--color-surface` (`bg-surface`) | `#FFFDF8` | Card surfaces, modal dialog background, input backgrounds |
| `--bg-tint-orange` | `--color-tint` (`bg-tint`) | `#FDE7D3` | Hover states, resource tags, verification callout tint, confusion matrix diagonal |
| `--bg-disclaimer` | `--color-disclaimer` (`bg-disclaimer`) | `#3B2412` | Persistent sticky top safety disclaimer banner (`role="note"`) |
| `--bg-alert-fallback` | `--color-alert-fallback` | `#FFF4E5` | Rule-based fallback warning banner background |
| `--text-primary` | `--color-ink` (`text-ink`) | `#2B1A0E` | Headings, citizen messages, primary card labels, numbers |
| `--text-secondary` | `--color-ink-secondary` (`text-ink-secondary`) | `#5C4630` | Subheadings, secondary labels, footer lead, helper explanations |
| `--text-muted` | `--color-ink-muted` (`text-ink-muted`) | `#7A6248` | Character counters, timestamps, empty-state metadata, placeholders |
| `--text-on-brand` | `--color-on-brand` (`text-on-brand`) | `#FFFFFF` | Labels on solid orange primary buttons, active console tabs, map marker letters |
| `--text-disclaimer` | `--color-disclaimer-ink` | `#FBF4E6` | Permanent disclaimer text on dark brown background |
| `--brand-primary` | `--color-brand` (`bg-brand` / `text-brand`) | `#C2410C` | Primary action buttons, active tab pills, text links, progress fill |
| `--brand-hover` | `--color-brand-hover` | `#9A3412` | Hover state for primary orange buttons & dark orange text on `--bg-tint-orange` |
| `--brand-accent` | `--color-brand-accent` | `#EA580C` | Large decorative accents (disclaimer bottom hairline, icon badge border) — **never** used for small text |
| `--border-subtle` | `--color-line` (`border-line`) | `#E7D5B5` | Card frames, section borders, table dividers (`1px` warm beige frame) |
| `--border-input` | `--color-line-input` | `#8A7153` | Form control borders, textareas, selects, secondary outlined button borders (`>= 4.20:1`) |
| `--border-input-band` | `--color-line-input-band` | `#856C4E` | Form control borders sitting directly on `#F5E9D3` secondary bands (`4.11:1`) |
| `--focus-ring` | — | `#C2410C` | `2px` focus-visible outline color paired with `2px` `--focus-offset` (`#FFFDF8`) |
| `--urgency-critical-fg` / `-bg` / `-edge` | `crit-fg` / `crit-bg` / `crit-edge` | `#9F1239` / `#FFE4E6` / `#BE123C` | Critical urgency badge, left card border, SVG hatched bar edge |
| `--urgency-high-fg` / `-bg` / `-edge` | `high-fg` / `high-bg` / `high-edge` | `#9A3412` / `#FFEDD5` / `#C2410C` | High urgency badge, left card border, verification alert badge |
| `--urgency-medium-fg` / `-bg` / `-edge` | `med-fg` / `med-bg` / `med-edge` | `#854D0E` / `#FEF3C7` / `#B45309` | Medium urgency badge, left card border, SVG bar |
| `--urgency-low-fg` / `-bg` / `-edge` | `low-fg` / `low-bg` / `low-edge` | `#3F4F3A` / `#E8EFDC` / `#4D6447` | Low urgency badge, left card border, olive-slate SVG bar |
| `--status-verified-fg` / `-bg` / `-edge` | `ver-fg` / `ver-bg` / `ver-edge` | `#166534` / `#DCFCE7` / `#15803D` | Verified / Edited operator badge & verified map count chip |
| `--status-rejected-fg` / `-bg` / `-edge` | `rej-fg` / `rej-bg` / `rej-edge` | `#57534E` / `#F1EAE0` / `#78716C` | Rejected status pill & counter tile |
| `--status-merged-fg` / `-bg` / `-edge` | `merg-fg` / `merg-bg` / `merg-edge` | `#1E4D4F` / `#E1EFEF` / `#1E4D4F` | Merged duplicate cluster pill & counter badge |
| `--status-simulated-fg` / `-bg` / `-edge` | `sim-fg` / `sim-bg` / `sim-edge` | `#5C4630` / `#F5E9D3` / `#8A7153` | Dashed-border Simulated origin badge (`Replay` / `Live AI`) |

> **Palette Adjustments Made for WCAG AA Compliance:**
> 1. When placing orange text over soft tint `#FDE7D3`, brand `#C2410C` measures `4.33:1` (below `4.5:1`), so active tab text, fallback callouts, and labels over `#FDE7D3` use `--brand-hover` (`#9A3412`, **`6.11:1`**) or `#2B1A0E` (**`13.96:1`**).
> 2. Decorative frame border `#E7D5B5` measures `1.42:1` on cards, so interactive input/select/textarea/button boundaries use `--border-input` (`#8A7153`, **`4.52:1`** on `#FFFDF8` / **`4.20:1`** on `#FBF4E6`) rather than subtle card frames.

---

## 2. Computed Contrast Verification (`verifyPaletteContrast()`)

All **42** checked pairs pass automated assertions in [src/tests/unit/theme.test.ts](../src/tests/unit/theme.test.ts):

### Normal Text Pairs (WCAG AA minimum `4.5:1`)

| Pair | Foreground | Background | Computed Ratio |
| --- | --- | --- | --- |
| Primary text on page background | `#2B1A0E` | `#FBF4E6` | **15.26:1** |
| Primary text on secondary band | `#2B1A0E` | `#F5E9D3` | **13.91:1** |
| Primary text on card surface | `#2B1A0E` | `#FFFDF8` | **16.44:1** |
| Primary text on soft orange tint | `#2B1A0E` | `#FDE7D3` | **13.96:1** |
| Secondary text on page background | `#5C4630` | `#FBF4E6` | **8.08:1** |
| Secondary text on secondary band | `#5C4630` | `#F5E9D3` | **7.36:1** |
| Secondary text on card surface | `#5C4630` | `#FFFDF8` | **8.70:1** |
| Muted text on card surface | `#7A6248` | `#FFFDF8` | **5.63:1** |
| Muted text on page background | `#7A6248` | `#FBF4E6` | **5.23:1** |
| Muted text on secondary band | `#7A6248` | `#F5E9D3` | **4.76:1** |
| White label on brand primary button | `#FFFFFF` | `#C2410C` | **5.18:1** |
| White label on brand hover button | `#FFFFFF` | `#9A3412` | **7.31:1** |
| Brand orange link on card surface | `#C2410C` | `#FFFDF8` | **5.09:1** |
| Brand orange link on page background | `#C2410C` | `#FBF4E6` | **4.73:1** |
| Brand hover text on soft orange tint | `#9A3412` | `#FDE7D3` | **6.11:1** |
| Urgency Critical badge | `#9F1239` | `#FFE4E6` | **6.68:1** |
| Urgency High badge | `#9A3412` | `#FFEDD5` | **6.38:1** |
| Urgency Medium badge | `#854D0E` | `#FEF3C7` | **6.15:1** |
| Urgency Low badge | `#3F4F3A` | `#E8EFDC` | **7.45:1** |
| Status Verified badge | `#166534` | `#DCFCE7` | **6.49:1** |
| Status Rejected badge | `#57534E` | `#F1EAE0` | **6.39:1** |
| Status Merged badge | `#1E4D4F` | `#E1EFEF` | **7.98:1** |
| Status Simulated badge | `#5C4630` | `#F5E9D3` | **7.36:1** |
| Disclaimer banner text on dark brown | `#FBF4E6` | `#3B2412` | **13.26:1** |
| Fallback warning text on alert cream | `#9A3412` | `#FFF4E5` | **6.72:1** |
| Danger outline button text on card surface | `#9F1239` | `#FFFDF8` | **7.89:1** |
| Danger solid button text on deep red | `#FFFFFF` | `#9F1239` | **8.02:1** |
| White letter inside Critical map marker | `#FFFFFF` | `#9F1239` | **8.02:1** |
| White letter inside High map marker | `#FFFFFF` | `#C2410C` | **5.18:1** |
| White letter inside Medium map marker | `#FFFFFF` | `#854D0E` | **6.85:1** |
| White letter inside Low map marker | `#FFFFFF` | `#3F4F3A` | **8.78:1** |

### UI Components, Edges & Large Elements (WCAG AA minimum `3.0:1`)

| Pair | Foreground | Background | Computed Ratio |
| --- | --- | --- | --- |
| Accent orange decorative mark on card surface | `#EA580C` | `#FFFDF8` | **3.50:1** |
| Accent orange decorative mark on page background | `#EA580C` | `#FBF4E6` | **3.25:1** |
| Input / secondary button border on card surface | `#8A7153` | `#FFFDF8` | **4.52:1** |
| Input / secondary button border on page background | `#8A7153` | `#FBF4E6` | **4.20:1** |
| Input border on secondary band | `#856C4E` | `#F5E9D3` | **4.11:1** |
| Focus ring on card surface | `#C2410C` | `#FFFDF8` | **5.09:1** |
| Focus ring on page background | `#C2410C` | `#FBF4E6` | **4.73:1** |
| Critical left card edge / chart bar on card surface | `#BE123C` | `#FFFDF8` | **6.18:1** |
| High left card edge / chart bar on card surface | `#C2410C` | `#FFFDF8` | **5.09:1** |
| Medium left card edge / chart bar on card surface | `#B45309` | `#FFFDF8` | **4.94:1** |
| Low left card edge / chart bar on card surface | `#4D6447` | `#FFFDF8` | **6.40:1** |

---

## 3. Typography, Spacing, Radii & Elevation

- **System Font Stack (Zero External Font Requests / Strict CSP Intact):**
  `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, "Nirmala UI", "Noto Sans", "Noto Sans Devanagari", "Noto Sans Bengali", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`
  - Base body font size: `16px` (`line-height: 1.6`).
  - Headings (`h1`–`h4`): `font-weight: 700`, `letter-spacing: -0.015em`.
  - Localized `lang` attributes (`hi`, `bn`, `en`) applied to message text blocks for accurate Hindi/Bengali glyph shaping.
- **8px Spacing Scale & Border Radii:**
  - `--space-1: 4px`, `--space-2: 8px`, `--space-3: 16px`, `--space-4: 24px`, `--space-5: 32px` (applied alongside `gap-2`, `gap-4`, `p-4`, `p-6`, `space-y-4`, `space-y-6`).
  - `--radius-sm: 8px` (disclosure rows, sub-tabs), `--radius-md: 12px` (`.btn-*`, `.input-field`, alert banners), `--radius-lg: 16px` (`.card-surface`, `.section-band`, map frame), `--radius-pill: 9999px` (stat chips, status/urgency badges).
- **Warm Shadows:**
  - `--shadow-card`: `0 1px 2px rgba(120, 70, 20, 0.08), 0 6px 18px rgba(120, 70, 20, 0.06)`
  - `--shadow-modal`: `0 10px 30px rgba(43, 26, 14, 0.18), 0 2px 8px rgba(120, 70, 20, 0.12)`

---

## 4. Interaction, Layout & Accessibility Rules

- **Button Grammar:** `.btn-primary` (solid orange `#C2410C`), `.btn-secondary` (outlined beige surface `#FFFDF8` with `4.52:1` `#8A7153` border), and `.btn-danger` / `.btn-danger-solid` (`#9F1239`). All interactive buttons enforce `min-height: 44px`, `150ms ease` transitions, clear disabled opacity, and crisp `2px` orange focus rings.
- **Zero Color-Only Signals:** Every urgency tier combines a left card bar + icon + label (and distinct SVG shapes `[C]` Octagon, `[H]` Triangle, `[M]` Square, `[L]` Circle on Map markers plus hatched pattern fill on Critical SVG chart bars); Simulated tags use a dashed border alongside `"Simulated"`; Verified/Rejected pills pair Lucide icons with explicit text.
- **Responsive Layout:** Single-column mobile layout (`360px`+) with a sticky top segmented tab bar directly beneath the sticky safety disclaimer (preserving WCAG DOM focus order), scaling to 2-column (`lg:`) and 3-column (`xl:`) layouts on desktop; wide tables use contained `overflow-x-auto` wrappers so page-level horizontal scroll remains `0`.
- **Reduced Motion:** `globals.css` collapses transitions and animations (`0.01ms`) and Leaflet disables pan/zoom animations when `(prefers-reduced-motion: reduce)` matches.
