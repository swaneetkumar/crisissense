import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PALETTE_CONTRAST_CHECKS,
  THEME_TOKENS_CSS_VARS,
  contrastRatio,
  verifyPaletteContrast,
} from "@/lib/theme";

describe("Phase 14 Theme Tokens & WCAG AA Contrast", () => {
  it("keeps every text/background pair >= 4.5:1 and every UI border/accent/ring >= 3.0:1", () => {
    const results = verifyPaletteContrast();
    expect(results.length).toBe(PALETTE_CONTRAST_CHECKS.length);

    const failures = results.filter((entry) => !entry.passes);
    expect(failures).toEqual([]);

    for (const entry of results) {
      expect(entry.actualRatio).toBeGreaterThanOrEqual(
        entry.kind === "normal-text" ? 4.5 : 3.0
      );
    }

    // Spot check key brand and readability pairs directly
    expect(contrastRatio("#2B1A0E", "#FBF4E6")).toBeGreaterThanOrEqual(15.0);
    expect(contrastRatio("#FFFFFF", "#C2410C")).toBeGreaterThanOrEqual(5.0);
    expect(contrastRatio("#FBF4E6", "#3B2412")).toBeGreaterThanOrEqual(13.0);
  });

  it("keeps CSS :root custom properties in globals.css aligned with theme.ts tokens and light color-scheme", () => {
    const cssPath = path.resolve(process.cwd(), "src/app/globals.css");
    const css = fs.readFileSync(cssPath, "utf8");

    expect(css).toContain("color-scheme: light;");
    expect(css).not.toContain("color-scheme: dark;");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");

    for (const [cssVar, expectedValue] of Object.entries(
      THEME_TOKENS_CSS_VARS
    )) {
      expect(css).toContain(cssVar);
      // Normalize whitespace for multi-line CSS variable declarations
      const compactCss = css.replace(/\s+/g, " ");
      const compactExpected = expectedValue.replace(/\s+/g, " ");
      expect(compactCss).toContain(`${cssVar}: ${compactExpected}`);
    }
  });

  it("uses system fonts with zero external font CDNs in globals.css or next.config.ts", () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/globals.css"),
      "utf8"
    );
    const nextConfig = fs.readFileSync(
      path.resolve(process.cwd(), "next.config.ts"),
      "utf8"
    );

    expect(css).toContain("Noto Sans Devanagari");
    expect(css).toContain("Noto Sans Bengali");
    expect(css).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(nextConfig).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });
});
