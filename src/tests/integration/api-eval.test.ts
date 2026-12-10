import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDeterministicEvaluation } from "@/agents/eval-runner";
import { GET, POST } from "@/app/api/eval/route";
import { EvalResultsSchema } from "@/lib/eval-metrics";
import { evalRateLimiter } from "@/lib/rate-limit";

function makeEvalPost(
  body: unknown,
  ip = "10.0.2.1",
  headers: Record<string, string> = {}
): Request {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://localhost/api/eval", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...headers,
    },
    body: payload,
  });
}

describe("GET and POST /api/eval", () => {
  const originalPath = process.env.EVAL_RESULTS_PATH;

  beforeEach(() => {
    vi.clearAllMocks();
    evalRateLimiter.reset();
    delete process.env.EVAL_RESULTS_PATH;
  });

  afterEach(() => {
    process.env.EVAL_RESULTS_PATH = originalPath;
  });

  it("GET returns no-snapshot state cleanly when snapshot file is absent", async () => {
    process.env.EVAL_RESULTS_PATH = path.join(
      os.tmpdir(),
      `non-existent-eval-${Date.now()}.json`
    );
    const res = await GET();
    const json = (await res.json()) as {
      has_snapshot: boolean;
      snapshot: unknown;
      message: string | null;
    };

    expect(res.status).toBe(200);
    expect(json.has_snapshot).toBe(false);
    expect(json.snapshot).toBeNull();
    expect(json.message).toMatch(/no evaluation snapshot/i);
  });

  it("GET returns validated snapshot when present", async () => {
    const tmpFile = path.join(os.tmpdir(), `valid-eval-${Date.now()}.json`);
    const sample = await runDeterministicEvaluation();
    fs.writeFileSync(tmpFile, JSON.stringify(sample), "utf8");
    process.env.EVAL_RESULTS_PATH = tmpFile;

    try {
      const res = await GET();
      const json = (await res.json()) as {
        has_snapshot: boolean;
        snapshot: unknown;
      };
      expect(res.status).toBe(200);
      expect(json.has_snapshot).toBe(true);
      const parsed = EvalResultsSchema.parse(json.snapshot);
      expect(parsed.dataset_size).toBe(40);
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });

  it("POST supports deterministic evaluation, rejects mode=live (400), rejects bad Content-Type (415), and enforces IP rate limits (429)", async () => {
    // Reject wrong Content-Type
    const wrongTypeRes = await POST(
      makeEvalPost({ mode: "deterministic" }, "10.0.2.1", {
        "content-type": "text/plain",
      })
    );
    expect(wrongTypeRes.status).toBe(415);

    // Reject live mode from browser
    const liveRes = await POST(makeEvalPost({ mode: "live" }, "10.0.2.1"));
    expect(liveRes.status).toBe(400);
    const liveJson = (await liveRes.json()) as { error: string; message: string };
    expect(liveJson.error).toBe("LIVE_EVAL_CLI_ONLY");
    expect(liveJson.message).toMatch(/command line/i);

    // Reject extra unexpected keys strictly
    const extraKeyRes = await POST(
      makeEvalPost({ mode: "deterministic", extra: 1 }, "10.0.2.1")
    );
    expect(extraKeyRes.status).toBe(400);

    // Valid deterministic run
    const okRes = await POST(
      makeEvalPost({ mode: "deterministic" }, "10.0.2.2")
    );
    expect(okRes.status).toBe(200);
    const rawText = await okRes.text();
    const okJson = JSON.parse(rawText) as { results: unknown };
    const validated = EvalResultsSchema.parse(okJson.results);
    expect(validated.mode).toBe("deterministic");
    expect(validated.dataset_size).toBe(40);
    expect(validated.duplicate_handling.wrong_merges).toBe(0);
    expect(rawText).not.toContain("55501-00042");

    // Exhaust rate limit on fresh IP (20/min) -> 21st returns 429 + Retry-After
    for (let i = 0; i < 20; i++) {
      const r = await POST(makeEvalPost({ mode: "live" }, "198.51.100.42"));
      expect(r.status).toBe(400);
    }
    const blocked = await POST(
      makeEvalPost({ mode: "deterministic" }, "198.51.100.42")
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });
});
