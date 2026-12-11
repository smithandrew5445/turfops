import type { NextConfig } from 'next'

import { STATIC_SECURITY_HEADERS } from './src/lib/http/security-headers'

// VERCEL BUILDS ITSELF, AND FIGHTING IT BREAKS THE BUILD.
//
// Vercel injects its own configuration during `vercel build` — the build log says so out loud:
// "Applying modifyConfig from Vercel". It sets up output file tracing for its own serverless
// packaging, and our `standalone` + pinned tracing root then describe a different layout than the
// one its packaging step goes looking for. The result is a build that compiles, typechecks and
// prerenders all 18 pages successfully and then dies at the very last step:
//
//   Error: ENOENT: no such file or directory, open '/vercel/path0/.next/next-server.js.nft.json'
//
// Both settings are correct and necessary OFF Vercel, and neither is safe to simply delete —
// `output: 'standalone'` IS rule 2 of the portability budget, and `outputFileTracingRoot` is what
// stops a stray parent lockfile silently nesting the standalone output somewhere the Dockerfile's
// COPY cannot find (see below). So they are applied everywhere EXCEPT on Vercel's own builder.
//
// `process.env.VERCEL` is set to '1' by Vercel during builds and at runtime. Deliberately not
// `VERCEL_ENV`, which is absent in some build contexts.
const onVercel = process.env.VERCEL === '1'

const nextConfig: NextConfig = {
  // PORTABILITY BUDGET rule 2: 'standalone' emits a self-contained server bundle so the
  // same Docker image runs on a $5/mo VPS via `docker compose up`. Without this the
  // phase-2 move off Vercel is a rewrite instead of a config change.
  //
  // SKIPPED ON VERCEL ONLY, and this does not weaken the rule. The Docker image is built from this
  // same config by `npm run docker:build`, where VERCEL is unset — so the standalone output is still
  // produced, still maintained, and still the artifact phase 2 deploys. What is skipped is asking
  // Vercel to produce an artifact Vercel does not use, which is what broke the build.
  //
  // TURF-042 is the ticket that actually boots that image and proves this claim.
  ...(onVercel ? {} : { output: 'standalone' as const }),

  // Pin the file-tracing root to this project. Next otherwise walks up looking for a
  // workspace root, and any stray lockfile in a parent directory (a home-directory
  // package-lock.json will do it) silently nests the standalone output under the inferred
  // path — so .next/standalone/server.js is missing and the Docker COPY produces an image
  // that cannot boot. Pinning it makes the build identical on any machine and in CI.
  //
  // Also skipped on Vercel: it manages its own tracing root, and overriding it is half of the
  // ENOENT above.
  ...(onVercel ? {} : { outputFileTracingRoot: __dirname }),

  // `X-Powered-By: Next.js` tells a scanner which advisories to try first, and buys nothing.
  poweredByHeader: false,

  // The headers that need no runtime configuration. The Content-Security-Policy is NOT here: it
  // names the object-store origin, which only exists at runtime, so src/proxy.ts sets it per
  // request (src/lib/http/security-headers.ts says why).
  async headers() {
    return [{ source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] }]
  },

  experimental: {
    // WHY THIS NUMBER MUST STAY ABOVE readCapped's CEILING (TURF-052).
    //
    // src/proxy.ts matches the upload routes, and when a proxy is configured Next clones and
    // buffers the request body so both the proxy and the route can read it. Past this limit it does
    // NOT reject — the shipped docs are explicit: "The request will continue processing normally,
    // but only the partial body will be available". The body is TRUNCATED, and a truncated
    // multipart envelope fails to parse, which surfaced as a 400 "could not be read" on the 11MB
    // phone photo the 12MB cap was specifically chosen to accept.
    //
    // 13MB is not arbitrary: it must exceed MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES
    // (12MB + 64KB = 12,648,448), the same bound both upload routes check.
    // RAISING THE UPLOAD CONSTANTS WITHOUT RAISING THIS RESTORES THE BUG SILENTLY, and silently is
    // the whole problem: nothing fails, the bytes just stop arriving.
    //
    // WHAT THIS DOES *NOT* DO, measured rather than assumed — truncation still happens. A 20MB body
    // is still truncated, now at 13MB instead of 10MB, and the log still says so. The fix does not
    // prevent truncation; it guarantees the truncation point sits ABOVE the ceiling the routes
    // enforce, so `readCapped` has already seen 12,648,448 bytes go by and cancelled with a 413
    // before a partial envelope can reach the multipart parser. An earlier draft of this comment
    // claimed truncation never occurs. It does. The invariant is the ordering of the two numbers.
    //
    // Not `middlewareClientMaxBodySize`: deprecated in Next 16 (config-shared.d.ts:1130), and
    // setting both throws. TURF-052 names the deprecated key.
    //
    // THE COST, because this is global and the ticket's objection deserves a number rather than a
    // reassurance. It grants no route the ability to ACCEPT a large body — the per-route streaming
    // guards remain the control — but every route now buffers up to 13MB before its own logic runs.
    // Measured: a 20MB POST to /properties is still refused, and still costs the buffer first. Eight
    // concurrent junk POSTs is ~104MB resident, which matters on Vercel Hobby and on a $5-15 VPS.
    // Accepted deliberately: the alternative is refusing a photo the phone produced, in a snowstorm.
    //
    // Deliberately OUTSIDE the onVercel guards: the truncation is Next's behaviour, not Vercel's,
    // so the Docker image must carry the identical setting (portability budget).
    proxyClientMaxBodySize: 13 * 1024 * 1024,
  },
}

export default nextConfig
