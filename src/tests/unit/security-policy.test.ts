import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { scanBundleContent } from "../../../scripts/scan-bundle";
import { scanTextForSecrets } from "../../../scripts/scan-secrets";

function collectSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }

  return files;
}

function collectClientReachableFiles(srcRoot: string): string[] {
  const seeds = [
    ...collectSourceFiles(path.join(srcRoot, "components")),
    ...collectSourceFiles(path.join(srcRoot, "app")).filter((filePath) => {
      if (filePath.includes(`${path.sep}api${path.sep}`)) {
        return false;
      }
      const text = fs.readFileSync(filePath, "utf8");
      return /^\s*["']use client["']/.test(text);
    }),
  ];

  const visited = new Set<string>();
  const queue = [...seeds];
  const importPattern = /(?:from|import)\s+["'](@\/[^"']+|\.\.?\/[^"']+)["']/g;

  const resolveCandidate = (fromFile: string, specifier: string): string | null => {
    const base = specifier.startsWith("@/")
      ? path.join(srcRoot, specifier.slice(2))
      : path.resolve(path.dirname(fromFile), specifier);
    for (const ext of ["", ".ts", ".tsx", ".js", ".jsx", `${path.sep}index.ts`, `${path.sep}index.tsx`]) {
      const candidate = `${base}${ext}`;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  };

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const content = fs.readFileSync(current, "utf8");
    let match: RegExpExecArray | null;
    importPattern.lastIndex = 0;
    while ((match = importPattern.exec(content)) !== null) {
      const resolved = resolveCandidate(current, match[1]!);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  return Array.from(visited);
}

describe("XSS, unsafe DOM sink, and client secret boundary guards", () => {
  it("contains zero forbidden DOM/eval sinks across all files in src/", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const files = collectSourceFiles(srcRoot);
    expect(files.length).toBeGreaterThan(10);

    // Built dynamically so this policy file itself cannot trigger literal regex self-matches.
    const forbiddenPatterns = [
      new RegExp(["dangerously", "SetInnerHTML"].join("")),
      new RegExp(["\\.inner", "HTML\\b"].join("")),
      new RegExp(["\\.outer", "HTML\\b"].join("")),
      new RegExp(["insertAdjacent", "HTML"].join("")),
      new RegExp(["document\\.write", "(?:ln)?\\b"].join("")),
      new RegExp(["\\beval", "\\s*\\("].join("")),
      new RegExp(["new\\s+", "Function\\s*\\("].join("")),
    ];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      for (const pattern of forbiddenPatterns) {
        expect(pattern.test(content), `${filePath} matched ${pattern}`).toBe(
          false
        );
      }
    }
  });

  it("never references GEMINI_API_KEY or NEXT_PUBLIC_ in client components or client-imported modules, and marks gemini wrapper server-only", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const clientFiles = collectClientReachableFiles(srcRoot);
    expect(clientFiles.length).toBeGreaterThan(5);

    const apiKeyName = ["GEMINI", "API", "KEY"].join("_");
    const nextPublicPrefix = ["NEXT", "PUBLIC_"].join("_");

    for (const filePath of clientFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `${filePath} leaked ${apiKeyName}`).not.toContain(apiKeyName);
      expect(content, `${filePath} referenced ${nextPublicPrefix}`).not.toContain(
        nextPublicPrefix
      );
      expect(content, `${filePath} imported server gemini wrapper`).not.toMatch(
        /@\/lib\/gemini|@google\/genai/
      );
    }

    const geminiWrapper = fs.readFileSync(
      path.join(srcRoot, "lib", "gemini.ts"),
      "utf8"
    );
    expect(geminiWrapper.startsWith('import "server-only";')).toBe(true);
  });

  it("detects Google keys, private key headers, assigned tokens, and client bundle leaks without printing secret values", () => {
    const fakeAiZa = ["AIza", "SyDemoKey123456789012345678901234567"].join("");
    const fakeAq = ["AQ.", "Ab8RN6MockToken1234567890ABCDEF"].join("");
    const fakePem = ["-----BEGIN ", "RSA PRIVATE KEY", "-----"].join("");
    const fakeToken = ["sk", "live", "veryLongSecretTokenValue12345"].join("_");
    const fakeAssigned = `${"MY_SECRET"}_TOKEN = "${fakeToken}"`;

    const findings = scanTextForSecrets(
      [fakeAiZa, fakeAq, fakePem, fakeAssigned, "GEMINI_API_KEY=your_key_here"].join(
        "\n"
      ),
      "mock-file.ts"
    );

    expect(findings.map((f) => f.rule)).toEqual([
      "google_aiza_api_key",
      "google_aq_api_key",
      "private_key_header",
      "assigned_secret_token",
    ]);
    expect(JSON.stringify(findings)).not.toContain(fakeAiZa);
    expect(JSON.stringify(findings)).not.toContain(fakeAq);
    expect(JSON.stringify(findings)).not.toContain("sk_live_");

    const bundleHits = scanBundleContent(
      `window.k="${["GEMINI", "API", "KEY"].join("_")}";window.s="${fakeAiZa}"`,
      ".next/static/chunks/test.js",
      [fakeAiZa]
    );
    expect(bundleHits.map((h) => h.rule)).toEqual([
      "api_key_identifier_in_client_bundle",
      "google_aiza_key_in_client_bundle",
      "configured_secret_value_in_client_bundle",
    ]);
    expect(JSON.stringify(bundleHits)).not.toContain(fakeAiZa);
  });

  it("configures CSP and browser security headers across all routes in next.config.ts", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const headerRules = (await nextConfig.headers?.()) ?? [];
    const catchAll = headerRules.find((r) => r.source === "/(.*)");
    expect(catchAll).toBeDefined();

    const byKey = new Map(
      (catchAll?.headers ?? []).map((h) => [h.key, h.value])
    );
    const csp = byKey.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("img-src 'self' data: blob: https://tile.openstreetmap.org");
    expect(csp).toContain("https://*.tile.openstreetmap.org");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");

    expect(byKey.get("X-Content-Type-Options")).toBe("nosniff");
    expect(byKey.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(byKey.get("X-Frame-Options")).toBe("DENY");
    expect(byKey.get("Permissions-Policy")).toBe(
      "camera=(), geolocation=(), microphone=(self)"
    );
  });
});
