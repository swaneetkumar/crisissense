import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Security trade-off note: Static `headers()` in `next.config.ts` cannot emit a unique
// per-request cryptographic nonce without converting all pages into dynamic SSR via `proxy.ts`.
// Because Next.js App Router injects inline hydration bootstrap scripts (`self.__next_f.push`),
// `script-src` keeps `'unsafe-inline'` while restricting `'unsafe-eval'` to `development` only
// (React dev stack reconstruction / HMR). All user/model data renders via React text nodes with
// zero HTML sinks and ingress tag/control stripping.
const cspHeaderValue = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: cspHeaderValue,
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), geolocation=(), microphone=(self)",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/api/eval": ["./data/eval-results.json"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
