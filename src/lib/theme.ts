export const THEME_COLORS = {
  bgPage: "#FBF4E6",
  bgSecondary: "#F5E9D3",
  bgSurface: "#FFFDF8",
  bgTintOrange: "#FDE7D3",
  bgDisclaimer: "#3B2412",
  bgAlertFallback: "#FFF4E5",

  textPrimary: "#2B1A0E",
  textSecondary: "#5C4630",
  textMuted: "#7A6248",
  textOnBrand: "#FFFFFF",
  textDisclaimer: "#FBF4E6",

  brandPrimary: "#C2410C",
  brandHover: "#9A3412",
  brandAccent: "#EA580C",

  borderSubtle: "#E7D5B5",
  borderInput: "#8A7153",
  borderInputMutedBand: "#856C4E",
  focusRing: "#C2410C",
  focusOffset: "#FFFDF8",

  urgencyCriticalFg: "#9F1239",
  urgencyCriticalBg: "#FFE4E6",
  urgencyCriticalEdge: "#BE123C",

  urgencyHighFg: "#9A3412",
  urgencyHighBg: "#FFEDD5",
  urgencyHighEdge: "#C2410C",

  urgencyMediumFg: "#854D0E",
  urgencyMediumBg: "#FEF3C7",
  urgencyMediumEdge: "#B45309",

  urgencyLowFg: "#3F4F3A",
  urgencyLowBg: "#E8EFDC",
  urgencyLowEdge: "#4D6447",

  statusVerifiedFg: "#166534",
  statusVerifiedBg: "#DCFCE7",
  statusVerifiedEdge: "#15803D",

  statusRejectedFg: "#57534E",
  statusRejectedBg: "#F1EAE0",
  statusRejectedEdge: "#78716C",

  statusMergedFg: "#1E4D4F",
  statusMergedBg: "#E1EFEF",
  statusMergedEdge: "#1E4D4F",

  statusSimulatedFg: "#5C4630",
  statusSimulatedBg: "#F5E9D3",
  statusSimulatedEdge: "#8A7153",
} as const;

export const THEME_TOKENS_CSS_VARS = {
  "--bg-page": THEME_COLORS.bgPage,
  "--bg-secondary": THEME_COLORS.bgSecondary,
  "--bg-surface": THEME_COLORS.bgSurface,
  "--bg-tint-orange": THEME_COLORS.bgTintOrange,
  "--bg-disclaimer": THEME_COLORS.bgDisclaimer,
  "--bg-alert-fallback": THEME_COLORS.bgAlertFallback,
  "--text-primary": THEME_COLORS.textPrimary,
  "--text-secondary": THEME_COLORS.textSecondary,
  "--text-muted": THEME_COLORS.textMuted,
  "--text-on-brand": THEME_COLORS.textOnBrand,
  "--text-disclaimer": THEME_COLORS.textDisclaimer,
  "--brand-primary": THEME_COLORS.brandPrimary,
  "--brand-hover": THEME_COLORS.brandHover,
  "--brand-accent": THEME_COLORS.brandAccent,
  "--border-subtle": THEME_COLORS.borderSubtle,
  "--border-input": THEME_COLORS.borderInput,
  "--focus-ring": THEME_COLORS.focusRing,
  "--focus-offset": THEME_COLORS.focusOffset,
  "--urgency-critical-fg": THEME_COLORS.urgencyCriticalFg,
  "--urgency-critical-bg": THEME_COLORS.urgencyCriticalBg,
  "--urgency-critical-edge": THEME_COLORS.urgencyCriticalEdge,
  "--urgency-high-fg": THEME_COLORS.urgencyHighFg,
  "--urgency-high-bg": THEME_COLORS.urgencyHighBg,
  "--urgency-high-edge": THEME_COLORS.urgencyHighEdge,
  "--urgency-medium-fg": THEME_COLORS.urgencyMediumFg,
  "--urgency-medium-bg": THEME_COLORS.urgencyMediumBg,
  "--urgency-medium-edge": THEME_COLORS.urgencyMediumEdge,
  "--urgency-low-fg": THEME_COLORS.urgencyLowFg,
  "--urgency-low-bg": THEME_COLORS.urgencyLowBg,
  "--urgency-low-edge": THEME_COLORS.urgencyLowEdge,
  "--status-verified-fg": THEME_COLORS.statusVerifiedFg,
  "--status-verified-bg": THEME_COLORS.statusVerifiedBg,
  "--status-verified-edge": THEME_COLORS.statusVerifiedEdge,
  "--status-rejected-fg": THEME_COLORS.statusRejectedFg,
  "--status-rejected-bg": THEME_COLORS.statusRejectedBg,
  "--status-rejected-edge": THEME_COLORS.statusRejectedEdge,
  "--status-merged-fg": THEME_COLORS.statusMergedFg,
  "--status-merged-bg": THEME_COLORS.statusMergedBg,
  "--status-merged-edge": THEME_COLORS.statusMergedEdge,
  "--status-simulated-fg": THEME_COLORS.statusSimulatedFg,
  "--status-simulated-bg": THEME_COLORS.statusSimulatedBg,
  "--status-simulated-edge": THEME_COLORS.statusSimulatedEdge,
  "--radius-sm": "8px",
  "--radius-md": "12px",
  "--radius-lg": "16px",
  "--radius-pill": "9999px",
  "--space-1": "4px",
  "--space-2": "8px",
  "--space-3": "16px",
  "--space-4": "24px",
  "--space-5": "32px",
  "--shadow-card":
    "0 1px 2px rgba(120, 70, 20, 0.08), 0 6px 18px rgba(120, 70, 20, 0.06)",
  "--shadow-modal":
    "0 10px 30px rgba(43, 26, 14, 0.18), 0 2px 8px rgba(120, 70, 20, 0.12)",
} as const;

export type ContrastKind = "normal-text" | "large-text-or-ui";

export interface PaletteContrastCheck {
  name: string;
  foreground: string;
  background: string;
  minRatio: number;
  kind: ContrastKind;
}

export function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`Expected 6-digit hex color, received "${hex}"`);
  }
  const value = Number.parseInt(normalized, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function relativeLuminance(hex: string): number {
  const channels = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045
      ? srgb / 12.92
      : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export const PALETTE_CONTRAST_CHECKS: readonly PaletteContrastCheck[] = [
  {
    name: "Primary text on page background",
    foreground: THEME_COLORS.textPrimary,
    background: THEME_COLORS.bgPage,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Primary text on secondary band",
    foreground: THEME_COLORS.textPrimary,
    background: THEME_COLORS.bgSecondary,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Primary text on card surface",
    foreground: THEME_COLORS.textPrimary,
    background: THEME_COLORS.bgSurface,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Primary text on soft orange tint",
    foreground: THEME_COLORS.textPrimary,
    background: THEME_COLORS.bgTintOrange,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Secondary text on page background",
    foreground: THEME_COLORS.textSecondary,
    background: THEME_COLORS.bgPage,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Secondary text on secondary band",
    foreground: THEME_COLORS.textSecondary,
    background: THEME_COLORS.bgSecondary,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Secondary text on card surface",
    foreground: THEME_COLORS.textSecondary,
    background: THEME_COLORS.bgSurface,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Muted text on card surface",
    foreground: THEME_COLORS.textMuted,
    background: THEME_COLORS.bgSurface,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Muted text on page background",
    foreground: THEME_COLORS.textMuted,
    background: THEME_COLORS.bgPage,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Muted text on secondary band",
    foreground: THEME_COLORS.textMuted,
    background: THEME_COLORS.bgSecondary,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "White label on brand primary button",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.brandPrimary,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "White label on brand hover button",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.brandHover,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Brand orange link on card surface",
    foreground: THEME_COLORS.brandPrimary,
    background: THEME_COLORS.bgSurface,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Brand orange link on page background",
    foreground: THEME_COLORS.brandPrimary,
    background: THEME_COLORS.bgPage,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Brand hover text on soft orange tint",
    foreground: THEME_COLORS.brandHover,
    background: THEME_COLORS.bgTintOrange,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Urgency Critical badge",
    foreground: THEME_COLORS.urgencyCriticalFg,
    background: THEME_COLORS.urgencyCriticalBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Urgency High badge",
    foreground: THEME_COLORS.urgencyHighFg,
    background: THEME_COLORS.urgencyHighBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Urgency Medium badge",
    foreground: THEME_COLORS.urgencyMediumFg,
    background: THEME_COLORS.urgencyMediumBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Urgency Low badge",
    foreground: THEME_COLORS.urgencyLowFg,
    background: THEME_COLORS.urgencyLowBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Status Verified badge",
    foreground: THEME_COLORS.statusVerifiedFg,
    background: THEME_COLORS.statusVerifiedBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Status Rejected badge",
    foreground: THEME_COLORS.statusRejectedFg,
    background: THEME_COLORS.statusRejectedBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Status Merged badge",
    foreground: THEME_COLORS.statusMergedFg,
    background: THEME_COLORS.statusMergedBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Status Simulated badge",
    foreground: THEME_COLORS.statusSimulatedFg,
    background: THEME_COLORS.statusSimulatedBg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Disclaimer banner text on dark brown",
    foreground: THEME_COLORS.textDisclaimer,
    background: THEME_COLORS.bgDisclaimer,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Fallback warning text on alert cream",
    foreground: THEME_COLORS.urgencyHighFg,
    background: THEME_COLORS.bgAlertFallback,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Danger outline button text on card surface",
    foreground: THEME_COLORS.urgencyCriticalFg,
    background: THEME_COLORS.bgSurface,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Danger solid button text on deep red",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.urgencyCriticalFg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "White letter inside Critical map marker",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.urgencyCriticalFg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "White letter inside High map marker",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.brandPrimary,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "White letter inside Medium map marker",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.urgencyMediumFg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "White letter inside Low map marker",
    foreground: THEME_COLORS.textOnBrand,
    background: THEME_COLORS.urgencyLowFg,
    minRatio: 4.5,
    kind: "normal-text",
  },
  {
    name: "Accent orange decorative mark on card surface",
    foreground: THEME_COLORS.brandAccent,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Accent orange decorative mark on page background",
    foreground: THEME_COLORS.brandAccent,
    background: THEME_COLORS.bgPage,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Input border on card surface",
    foreground: THEME_COLORS.borderInput,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Input border on page background",
    foreground: THEME_COLORS.borderInput,
    background: THEME_COLORS.bgPage,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Input border on secondary band",
    foreground: THEME_COLORS.borderInputMutedBand,
    background: THEME_COLORS.bgSecondary,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Focus ring on card surface",
    foreground: THEME_COLORS.focusRing,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Focus ring on page background",
    foreground: THEME_COLORS.focusRing,
    background: THEME_COLORS.bgPage,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Urgency Critical left edge / chart bar on card surface",
    foreground: THEME_COLORS.urgencyCriticalEdge,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Urgency High left edge / chart bar on card surface",
    foreground: THEME_COLORS.urgencyHighEdge,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Urgency Medium left edge / chart bar on card surface",
    foreground: THEME_COLORS.urgencyMediumEdge,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
  {
    name: "Urgency Low left edge / chart bar on card surface",
    foreground: THEME_COLORS.urgencyLowEdge,
    background: THEME_COLORS.bgSurface,
    minRatio: 3.0,
    kind: "large-text-or-ui",
  },
] as const;

export function verifyPaletteContrast(): Array<
  PaletteContrastCheck & { actualRatio: number; passes: boolean }
> {
  return PALETTE_CONTRAST_CHECKS.map((item) => {
    const actualRatio = contrastRatio(item.foreground, item.background);
    return {
      ...item,
      actualRatio,
      passes: actualRatio >= item.minRatio,
    };
  });
}
