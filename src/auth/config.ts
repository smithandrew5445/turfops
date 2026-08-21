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

// The flag that used to keep src/proxy.ts inert is GONE, along with its branch in that file.
// `src/app/(public)/sign-in/page.tsx` now exists and works (TURF-021), so redirecting
// unauthenticated traffic reaches a real screen instead of a 404 — which was the only reason the
// flag existed. Nothing about security changed with its removal: the guards in guard.ts deny
// independently of the proxy, because the session provider fails closed, and the proxy was never
// the boundary (docs/security-baseline.md § 2). It can see that a cookie is PRESENT, not that it
// is valid.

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
