import 'server-only'

// Auth configuration, read from the environment only. Nothing here is NEXT_PUBLIC_*, and
// nothing here may be imported by a client component — `server-only` makes that a build
// error rather than a code-review catch.

// Cookie names are unprefixed in dev because __Host- requires HTTPS, and a crew tablet on
// http://localhost would otherwise silently never receive a session.
const isProduction = process.env.NODE_ENV === 'production'

// __Host- pins the cookie to this exact host with Path=/ and forbids Domain, so a
// subdomain (a marketing site, a preview deploy) cannot set or read a session cookie.
export const SESSION_COOKIE_NAME = isProduction ? '__Host-turfops_session' : 'turfops_session'

// Session cookie attributes. sameSite 'lax' rather than 'strict' because Server Actions
// submit through native form POSTs and a strict cookie is withheld on some cross-site
// navigations back into the app; Next's Action origin check plus the Origin/Host comparison
// below is what covers CSRF.
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/',
} as const

// 30 days. Long enough that a crew member is not signing in at 4am during a snow event on a
// gloved touchscreen; short enough that a lost tablet's session eventually dies on its own.
// Revocation is the real control (sessions table), not expiry.
export const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000

// Rolling refresh: extend the session when it is more than a day old, rather than on every
// request, so a busy route day is not one database write per page view.
export const SESSION_REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000

// No /sign-in page exists yet, so redirecting unauthenticated traffic would send every request
// to a 404. (Better Auth itself IS installed — better-auth@^1.7.1 — and the auth tables ARE in
// drizzle/0000_slice1_core_schema.sql; an earlier version of this comment claimed otherwise and
// was stale.) This flag keeps the
// middleware inert until the sign-in route lands, WITHOUT weakening anything that matters:
// the guards in guard.ts already deny everything, because the session provider fails closed.
// Middleware was never the security boundary (docs/security-baseline.md § 2).
//
// TODO(TURF-011): delete this flag and its branch once src/app/(public)/sign-in exists.
export const IS_AUTH_WIRED = false

// Fail at boot, not at the first login attempt. A deploy missing AUTH_SECRET that appears
// to work is worse than one that refuses to start.
export function requireAuthSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (!secret || secret.length < 32 || secret === 'replace-me-with-a-generated-secret') {
    throw new Error(
      'AUTH_SECRET is missing, too short, or still the placeholder. ' +
        'Generate one with: openssl rand -base64 32',
    )
  }
  // Never logged, never returned to a client, never interpolated into an error message.
  return secret
}

export function requireAuthUrl(): string {
  const url = process.env.AUTH_URL
  if (!url) throw new Error('AUTH_URL is not set. Copy .env.example to .env and fill it in.')
  return url
}
