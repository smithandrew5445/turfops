import { auth } from '@/auth/better-auth'

// Better Auth's own endpoints: /api/auth/sign-in/email, /api/auth/sign-out,
// /api/auth/get-session, and the password-reset pair. The catch-all `[...all]` segment is what
// hands the library its whole route table under one file.
//
// NO ZOD SCHEMA HERE, AND THAT IS NOT AN EXEMPTION FROM ADR-0002. This handler declares no
// contract of its own — it forwards the request unread to the library, which validates every
// endpoint's body against its own Zod schemas (`better-call` StrictEndpoint, e.g. the
// `z.ZodObject` on /get-session in better-auth/dist/api/routes/session.d.mts). Adding a schema
// here would mean re-declaring the library's input shape in a second place that can drift from
// it, and drift on an auth endpoint fails in the dangerous direction. Anything we write
// ourselves against these routes — the sign-in Server Action in TURF-021 — parses its own input.
//
// RATE LIMITING IS ALREADY ON for these paths: `rateLimit: { storage: 'database', enabled: true }`
// in src/auth/better-auth.ts, with the library's defaults of 3 requests per 10s on /sign-in and
// 3 per 60s on /request-password-reset. No hand-rolled throttle belongs here
// (docs/security-baseline.md § 3a).

// NODE RUNTIME, EXPLICITLY. Portability budget rule 3 (CLAUDE.md) — standard Node, no
// vendor-only primitive. It is also required rather than stylistic: the Postgres driver and the
// scrypt KDF do not run on the edge runtime. Stating it means a future default flip cannot
// silently move this route.
export const runtime = 'nodejs'

// Never prerendered, never cached. This route reads a cookie on every request and mints
// sessions; a cached response here would serve one user's session to the next caller.
export const dynamic = 'force-dynamic'

// NOT `toNextJsHandler(auth.handler)`, AND THE DIFFERENCE IS LOAD-BEARING.
//
// That is the library's documented one-liner, and it breaks `npm run build` with no environment.
// `auth.handler` is a PROPERTY READ, so it fires the lazy proxy in src/auth/better-auth.ts at
// MODULE SCOPE — and Next runs "Collecting page data" over every route module during the build.
// The build then fails with `AUTH_SECRET is missing`, verified:
//
//   Error: Failed to collect configuration for /api/auth/[...all]
//     [cause]: AUTH_SECRET is missing, too short, or still the placeholder
//     at Object.get (src/auth/better-auth.ts) ← the proxy, woken during the build
//
// `toNextJsHandler` itself is fine; the eager `.handler` read is the problem. Deferring that
// read into the request is the whole fix, and it is what makes the Dockerfile's
// credential-free build work. Keeping this route lazy is not a style preference — it is the same
// hard constraint documented on `db` in src/db/client.ts, and a previous attempt at this wiring
// broke exactly here.
//
// `requireAuthSecret()` is deliberately NOT weakened to accommodate the build. A build-time
// escape hatch in the secret validator is how a placeholder secret reaches production.
async function handle(request: Request): Promise<Response> {
  return auth.handler(request)
}

export const GET = handle
export const POST = handle
