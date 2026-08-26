/**
 * THE RATE-LIMIT KEY FOR AN UNAUTHENTICATED CALLER, and the honest name for what it is: a
 * best-effort client identity, not a trusted one.
 *
 * Extracted (TURF-019) because both upload routes had hand-rolled the same `x-forwarded-for`
 * parse. Two copies of a security-relevant expression is how they drift.
 *
 * WHY A SHARED FALLBACK BUCKET IS THE POINT, NOT A BUG. When the header is absent every caller
 * collapses onto one key and shares one window. That reads like a defect — it would throttle a
 * whole crew as a single entity — and the alternative is worse: a per-request random key is not a
 * rate limit at all, because every request gets a fresh counter and the limiter silently permits
 * everything. Given a choice between a limiter that is too strict when misconfigured and one that
 * is decorative when misconfigured, this project takes the first. A limit that fails OPEN is the
 * failure mode nobody notices; `src/auth/rate-limit-storage.ts` documents the other direction of
 * this same trade at length, and its conclusion was that a deny-everything limiter is worse than
 * none *on the sign-in path*, where lockout costs the owner their business at 4am. An upload
 * throttle is not that path: the crew's work is queued on the device (see src/offline/) and
 * retries, so a wrongly-throttled upload is a delay, not lost data.
 *
 * SO THE REAL REQUIREMENT IS DEPLOYMENT-SHAPED, and it is recorded here rather than discovered:
 * on Vercel this header is set by the platform and is trustworthy. On the phase-2 VPS (CLAUDE.md's
 * portability budget) whatever terminates TLS MUST set `x-forwarded-for`, or every crew member
 * shares one bucket. nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. That
 * belongs beside the body-size setting TURF-052 flagged for the same reverse proxy.
 *
 * AND IT IS SPOOFABLE WHERE NOTHING STRIPS IT. A client can send any value and cycle keys to
 * evade the limit. That is not fixable at this layer — it needs a trusted-proxy allow-list, which
 * is a phase-2 concern with a reverse proxy that does not exist yet. This limiter's job is to stop
 * a loop or a buggy client, which it does. It is not an anti-abuse control against a determined
 * attacker, and calling it one would be the dishonest version.
 */
export function rateLimitKeyForRequest(request: Request, scope: string): string {
  // The FIRST entry: a proxy chain appends, so the left-most value is the original client and
  // everything after it is infrastructure. Taking the last would key every request to our own
  // load balancer, which is one bucket for the whole world.
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()

  // Empty string guarded as well as null: a proxy that sets the header with no value is a real
  // configuration, and `''` would otherwise produce the key `scope:` and read as a valid identity.
  return `${scope}:${forwardedFor || 'unknown'}`
}
