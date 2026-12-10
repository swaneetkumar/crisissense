import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
}

const EXCLUDED_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "coverage",
  "out",
  "build",
  "dist",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".pdf",
  ".zip",
  ".gz",
]);

const ENV_LOCAL_PATTERN = /^\.env(?:\.[^.]+)?\.local$/i;

const PLACEHOLDER_VALUE_PATTERN =
  /your_key_here|example|placeholder|dummy|never-real|redacted|process\.env|import\.meta|test[-_]?mock|localhost/i;

// Construct secret regexes dynamically so this scanner file never self-matches.
const GOOGLE_AIZA_PATTERN = new RegExp(["AI", "za", "[0-9A-Za-z_-]{35}"].join(""));
const GOOGLE_AQ_PATTERN = new RegExp(["\\bAQ\\.", "[A-Za-z0-9_-]{20,}"].join(""));
const PRIVATE_KEY_HEADER_PATTERN = new RegExp(
  ["-----BEGIN ", "(?:[A-Z0-9 ]+)?PRIVATE KEY", "-----"].join("")
);
const GENERIC_ASSIGNED_TOKEN_PATTERN =
  /\b(?:GEMINI_API_KEY|API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET_KEY|PRIVATE_KEY|[A-Z][A-Z0-9_]*_(?:KEY|TOKEN|SECRET)|(?:api|auth|access|secret|private)(?:Key|Token|Secret))\b\s*[:=]\s*["'`]?([A-Za-z0-9+/=._-]{24,})["'`]?/;

export function isExcludedFile(fileName: string): boolean {
  if (ENV_LOCAL_PATTERN.test(fileName)) {
    return true;
  }
  if (fileName === "package-lock.json") {
    return true;
  }
  const ext = path.extname(fileName).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

export function scanTextForSecrets(
  content: string,
  relativePath: string
): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i] ?? "";
    const lineNumber = i + 1;

    if (GOOGLE_AIZA_PATTERN.test(lineText)) {
      findings.push({
        file: relativePath,
        line: lineNumber,
        rule: "google_aiza_api_key",
      });
    }

    if (GOOGLE_AQ_PATTERN.test(lineText)) {
      findings.push({
        file: relativePath,
        line: lineNumber,
        rule: "google_aq_api_key",
      });
    }

    if (PRIVATE_KEY_HEADER_PATTERN.test(lineText)) {
      findings.push({
        file: relativePath,
        line: lineNumber,
        rule: "private_key_header",
      });
    }

    const tokenMatch = GENERIC_ASSIGNED_TOKEN_PATTERN.exec(lineText);
    if (tokenMatch) {
      const candidateValue = tokenMatch[1] ?? "";
      if (!PLACEHOLDER_VALUE_PATTERN.test(candidateValue)) {
        findings.push({
          file: relativePath,
          line: lineNumber,
          rule: "assigned_secret_token",
        });
      }
    }
  }

  return findings;
}

export function collectFilesToScan(rootDir: string): string[] {
  const collected: string[] = [];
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

    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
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
        if (EXCLUDED_DIRS.has(entry.name)) {
          continue;
        }
        walk(fullPath);
      } else if (isFile) {
        if (isExcludedFile(entry.name)) {
          continue;
        }
        collected.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return collected;
}

export function scanRepositoryForSecrets(rootDir = process.cwd()): {
  scannedFiles: number;
  findings: SecretFinding[];
} {
  const files = collectFilesToScan(rootDir);
  const findings: SecretFinding[] = [];

  for (const absPath of files) {
    const relPath = path.relative(rootDir, absPath).replace(/\\/g, "/");
    let content: string;
    try {
      content = fs.readFileSync(absPath, "utf8");
    } catch {
      continue;
    }
    findings.push(...scanTextForSecrets(content, relPath));
  }

  return {
    scannedFiles: files.length,
    findings,
  };
}

function main(): void {
  const result = scanRepositoryForSecrets(process.cwd());
  if (result.findings.length > 0) {
    console.error(
      `Secret scan FAILED: found ${result.findings.length} potential secret(s) across ${result.scannedFiles} files:`
    );
    for (const hit of result.findings) {
      // Never print matched secret text or line contents; log only file, line, and rule ID.
      console.error(`  - ${hit.file}:${hit.line} (${hit.rule})`);
    }
    process.exit(1);
  }

  console.log(
    `Secret scan passed: scanned ${result.scannedFiles} files with 0 findings.`
  );
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  main();
}
