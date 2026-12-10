import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface BundleFinding {
  file: string;
  rule: string;
}

const BUNDLE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".html",
  ".txt",
]);

const API_KEY_IDENTIFIER = ["GEMINI", "API", "KEY"].join("_");
const PUBLIC_API_KEY_PREFIX = ["NEXT", "PUBLIC_", "GEMINI"].join("_");
const GOOGLE_AIZA_PATTERN = new RegExp(["AI", "za", "[0-9A-Za-z_-]{35}"].join(""));
const GOOGLE_AQ_PATTERN = new RegExp(["\\bAQ\\.", "[A-Za-z0-9_-]{20,}"].join(""));

function readEnvLocalKeyNeedle(rootDir: string): string | null {
  const envLocalPath = path.join(rootDir, ".env.local");
  if (!fs.existsSync(envLocalPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(envLocalPath, "utf8");
    const prefix = `${API_KEY_IDENTIFIER}=`;
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith(prefix)) {
        const value = trimmed
          .slice(prefix.length)
          .trim()
          .replace(/^["']|["']$/g, "");
        if (value && value !== "your_key_here" && value.length >= 10) {
          return value;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function scanBundleContent(
  content: string,
  relativePath: string,
  secretNeedles: readonly string[]
): BundleFinding[] {
  const hits: BundleFinding[] = [];

  if (content.includes(API_KEY_IDENTIFIER)) {
    hits.push({ file: relativePath, rule: "api_key_identifier_in_client_bundle" });
  }
  if (content.includes(PUBLIC_API_KEY_PREFIX)) {
    hits.push({ file: relativePath, rule: "next_public_gemini_in_client_bundle" });
  }
  if (GOOGLE_AIZA_PATTERN.test(content)) {
    hits.push({ file: relativePath, rule: "google_aiza_key_in_client_bundle" });
  }
  if (GOOGLE_AQ_PATTERN.test(content)) {
    hits.push({ file: relativePath, rule: "google_aq_key_in_client_bundle" });
  }
  for (const needle of secretNeedles) {
    if (needle && content.includes(needle)) {
      hits.push({ file: relativePath, rule: "configured_secret_value_in_client_bundle" });
    }
  }

  return hits;
}

export function scanStaticBundleDir(
  rootDir = process.cwd(),
  extraSecretNeedles: readonly string[] = []
): { exists: boolean; scannedFiles: number; findings: BundleFinding[] } {
  const staticDir = path.join(rootDir, ".next", "static");
  if (!fs.existsSync(staticDir)) {
    return { exists: false, scannedFiles: 0, findings: [] };
  }

  const needles = new Set<string>();
  const processKey = process.env[API_KEY_IDENTIFIER]?.trim();
  if (processKey && processKey !== "your_key_here" && processKey.length >= 10) {
    needles.add(processKey);
  }
  const envLocalKey = readEnvLocalKeyNeedle(rootDir);
  if (envLocalKey) {
    needles.add(envLocalKey);
  }
  for (const extra of extraSecretNeedles) {
    if (extra && extra.length >= 10) {
      needles.add(extra);
    }
  }

  const needleList = Array.from(needles);
  const files: string[] = [];

  const visitedDirs = new Set<string>();

  function walk(dir: string): void {
    let resolvedDir: string;
    try {
      resolvedDir = fs.realpathSync(dir);
    } catch {
      resolvedDir = path.resolve(dir);
    }
    if (visitedDirs.has(resolvedDir)) {
      return;
    }
    visitedDirs.add(resolvedDir);

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (!isDir && !isFile && entry.isSymbolicLink()) {
        try {
          const st = fs.statSync(fullPath);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        walk(fullPath);
      } else if (
        isFile &&
        BUNDLE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      ) {
        files.push(fullPath);
      }
    }
  }

  walk(staticDir);

  const findings: BundleFinding[] = [];
  for (const absPath of files) {
    const relPath = path.relative(rootDir, absPath).replace(/\\/g, "/");
    let content: string;
    try {
      content = fs.readFileSync(absPath, "utf8");
    } catch {
      continue;
    }
    findings.push(...scanBundleContent(content, relPath, needleList));
  }

  return {
    exists: true,
    scannedFiles: files.length,
    findings,
  };
}

function main(): void {
  const result = scanStaticBundleDir(process.cwd());
  if (!result.exists) {
    console.error(
      "Bundle scan failed: .next/static does not exist. Stop the dev server and run `npm run build` first."
    );
    process.exit(1);
  }

  if (result.findings.length > 0) {
    console.error(
      `Bundle scan FAILED: detected ${result.findings.length} forbidden secret reference(s) across ${result.scannedFiles} files:`
    );
    for (const hit of result.findings) {
      // Never print any secret value or matched slice.
      console.error(`  - ${hit.file} (${hit.rule})`);
    }
    process.exit(1);
  }

  console.log(
    `Bundle scan passed: scanned ${result.scannedFiles} files under .next/static with 0 secret leaks.`
  );
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  main();
}
