import { type Role, can } from './roles'

// Which roles may reach which route group. This is UX and defence-in-depth, NOT the
// security boundary: a redirect only shapes navigation, and every page still authorizes its
// own reads while every Server Action authorizes its own writes (ADR-0002). Pure and
// synchronous so it is testable without a request.

export type RouteAccess = 'allow' | 'redirect' | 'deny'

// Route groups match src/app/: (office), (field), (public).
//
// '/api/cron' is here for a reason worth stating, because it reads like a hole and is not one.
// A scheduler has NO SESSION COOKIE. The proxy's default-deny arm therefore redirected it to
// /sign-in?next=/api/cron/reset-demo — measured as a 307, meaning the cron job would have
// silently never run, forever, while looking configured. CLAUDE.md's portability budget makes
// cron "an authenticated route handler" precisely so it is not a Vercel-only primitive, and
// each such handler authorizes itself on a shared secret compared in constant time, rejecting
// BEFORE the lazy db proxy opens a connection (see src/app/api/cron/reset-demo/route.ts). So
// 'public' here means "the proxy does not shape its navigation", not "unauthenticated" — the
// same distinction that already applies to '/api/auth', which Better Auth guards itself.
// '/api/admin' is here for EXACTLY the same reason as '/api/cron', and the reason is worth repeating
// rather than cross-referencing: an operator calling `/api/admin/migrate` with `curl` and a bearer
// token has no session cookie either, so the default-deny arm would 307 it to /sign-in and the
// migration would silently never run while the deploy log looked fine. That is the failure mode this
// endpoint was built to END, so shipping it behind a redirect would be a perfect circle.
//
// 'public' means "the proxy does not shape its navigation", NOT "unauthenticated". The handler
// compares a shared secret in constant time and returns 404 — not 401 — before the lazy db proxy
// opens a connection, so an unauthenticated caller cannot even learn the endpoint exists.
const PUBLIC_PREFIXES = [
  '/sign-in',
  '/sign-out',
  '/api/auth',
  '/api/cron',
  '/api/admin',
  '/calculator',
  // A customer's quote. The long random token in the address is what lets them in (TURF-093).
  '/q',
] as const

/**
 * Public routes matched EXACTLY, with no prefix descent.
 *
 * '/' is the landing page — the portfolio front door, written for a hiring manager who has no
 * account. It was private until now, so a cookie-less visitor was redirected to
 * /sign-in?next=/ and the one page in the app aimed at them was the one page they could not
 * reach (scribe, TURF-024).
 *
 * It is a separate list rather than an entry in PUBLIC_PREFIXES because '/' prefix-matched
 * would make every route in the app public. The `startsWith(`${p}/`)` form happens to spell
 * '//' and so does not misfire today, but that is an accident of the implementation and not a
 * property worth resting the whole authorization surface on — one refactor of that line turns
 * an exact-match list into a total bypass. Kept exact so the failure is impossible rather than
 * merely unlikely.
 */
//
// The rest are exact for the same reason, and each was measured or reasoned as a 307 to sign-in:
//
//   - '/faq', '/privacy', '/terms' — the public pages beside the landing page (TURF-074). A privacy
//     policy you must sign in to read is not a privacy policy.
//   - '/robots.txt', '/sitemap.xml' — a crawler has no cookie. robots.txt 307'd to sign-in on the
//     live demo (TURF-041's findings), so crawlers got an HTML login page where the rules belong.
//   - '/manifest.webmanifest' — the same 307 (TURF-041). The browser fetches it WITHOUT
//     credentials by default, so even a signed-in crew tablet could not read it to install the app.
//   - '/opengraph-image' — the link-preview image. Slack, LinkedIn and iMessage fetch it with no
//     session; behind the proxy every shared link would preview as a broken image.
//
// src/config/site.ts keeps the SEO list; a test asserts every page on it is public here, so the two
// cannot drift, without letting a copy edit there widen the security surface here.
const PUBLIC_EXACT_PATHS = [
  '/',
  '/faq',
  '/privacy',
  '/terms',
  // The quote form on the business's website, and the link under its emails (TURF-090).
  '/quote',
  '/stop',
  // The Web Connector has no cookie either, and signs in inside the handler (TURF-092).
  '/api/quickbooks',
  '/robots.txt',
  '/sitemap.xml',
  '/manifest.webmanifest',
  '/opengraph-image',
] as const

// The landing page each role should be sent to when it lands somewhere it may not be.
//
// These MUST be routes that exist. They previously pointed at /dashboard and /field, neither
// of which was ever built, so a redirect delivered a 404 — and because the crew screen is
// /today, a crew member opening their own home screen was redirected away from it.
export const ROLE_HOME: Readonly<Record<Role, string>> = {
  // '/board' — the day board (src/app/(office)/board/page.tsx), built for TURF-023. Before it
  // existed the office user was sent to /today, a CREW screen, which strips money server-side by
  // design — so the owner's own signature view was invisible on the first screen they saw after
  // signing in. Named '/board' rather than '/dashboard' deliberately: "dashboard" names a genre of
  // stat-card grid the data cannot honestly fill yet, and "the board" is what this trade calls the
  // whiteboard in the shop. The page's own header comment carries the full argument.
  office: '/board',
  crew: '/today',
  // Deferred; the guards reject the role, so this exists only so the map is total.
  customer: '/sign-in',
}

// The crew-facing route group. `/today` is the field app — there is no `/field` path, and
// pointing policy at one silently redirected crews off their only screen.
const FIELD_PREFIXES = ['/today'] as const

export function isPublicPath(pathname: string): boolean {
  if ((PUBLIC_EXACT_PATHS as readonly string[]).includes(pathname)) return true
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

// The field app is the crew's home, and office users may also open it (a working owner runs
// a route). Everything else in the app is office-only, because the office surface is built
// around pricing, revenue, and the full customer list — exactly what crew must not read.
export function routeAccessFor(role: Role, pathname: string): RouteAccess {
  if (isPublicPath(pathname)) return 'allow'

  if (FIELD_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return can(role, 'visit:read:assigned_today') ? 'allow' : 'redirect'
  }

  // Default-deny by shape: an unrecognised in-app route is treated as office-only rather
  // than public, so adding a screen cannot accidentally expose it to crew.
  return can(role, 'visit:read:all') ? 'allow' : 'redirect'
}

export function redirectTargetFor(role: Role): string {
  return ROLE_HOME[role]
}
