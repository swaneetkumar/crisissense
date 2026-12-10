export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * In-memory sliding-window rate limiter.
 *
 * IMPORTANT SERVERLESS LIMITATION (Vercel / multi-instance deployments):
 * State is held in a per-process `Map` inside each Node.js serverless instance.
 * Cold starts reset counters cleanly, and horizontal scaling across concurrent
 * warm instances multiplies effective capacity by the number of active lambdas.
 * This protects each instance against single-client bursts without adding a DB;
 * multi-instance strict enforcement would require a shared store (e.g. Redis).
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(maxRequests = 20, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs = Date.now(), limitOverride?: number): RateLimitResult {
    const effectiveLimit =
      limitOverride && Number.isFinite(limitOverride) && limitOverride > 0
        ? Math.floor(limitOverride)
        : this.maxRequests;
    const windowStart = nowMs - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const recent = existing.filter((ts) => ts > windowStart);

    if (recent.length >= effectiveLimit) {
      this.buckets.set(key, recent);
      const oldestInWindow = recent[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldestInWindow + this.windowMs - nowMs);
      return {
        allowed: false,
        limit: effectiveLimit,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(nowMs);
    this.buckets.set(key, recent);

    // Prevent unbounded growth on bursty unique IPs in long-lived processes.
    if (this.buckets.size > 1000) {
      for (const [bucketKey, timestamps] of this.buckets.entries()) {
        const active = timestamps.filter((ts) => ts > windowStart);
        if (active.length === 0) {
          this.buckets.delete(bucketKey);
        }
      }
    }

    return {
      allowed: true,
      limit: effectiveLimit,
      remaining: Math.max(0, effectiveLimit - recent.length),
      retryAfterSeconds: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const DEFAULT_GLOBAL_GEMINI_RPM = 60;

export function getGlobalGeminiRpmLimit(): number {
  const raw = process.env.GEMINI_GLOBAL_RPM?.trim();
  if (!raw) {
    return DEFAULT_GLOBAL_GEMINI_RPM;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_GLOBAL_GEMINI_RPM;
}

export const triageRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
export const planRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
export const evalRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
export const globalGeminiCallLimiter = new SlidingWindowRateLimiter(
  DEFAULT_GLOBAL_GEMINI_RPM,
  60_000
);

export function consumeGlobalGeminiQuota(nowMs = Date.now()): RateLimitResult {
  return globalGeminiCallLimiter.check(
    "global_gemini_instance_quota",
    nowMs,
    getGlobalGeminiRpmLimit()
  );
}

export function extractClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const firstIp = forwarded.split(",")[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }
  return "127.0.0.1";
}
