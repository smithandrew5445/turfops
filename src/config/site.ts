// WHERE THIS DEPLOYMENT LIVES, and which of its pages a stranger may read (TURF-074).
//
// The origin is read from AUTH_URL rather than a new variable. Better Auth already needs the
// app's own public origin to build its callback URLs, so it is set on every real deployment; a
// second SITE_URL would be one more value that can disagree with the first, and a canonical URL
// that disagrees with the sign-in origin is a bug nobody would notice until a search engine did.
//
// The localhost fallback exists because `next build` evaluates robots.ts, sitemap.ts and
// metadataBase at BUILD time, and the build runs with AUTH_URL unset in verification
// (src/adapters/storage/sharp-transcoder.ts notes the same). Throwing here would fail the build
// over a value that only affects absolute URLs in a <head>.
const FALLBACK_ORIGIN = 'http://localhost:3000'

export function siteOrigin(): URL {
  const configured = process.env.AUTH_URL
  if (configured === undefined || configured === '') return new URL(FALLBACK_ORIGIN)
  // `.origin` drops any path: AUTH_URL is an origin by contract, and a trailing `/api/auth` on it
  // would otherwise leak into every canonical link.
  return new URL(new URL(configured).origin)
}

/**
 * The pages written for someone with no account — and therefore the ONLY pages a search engine,
 * the sitemap, or a link preview should ever see. Everything else in the app is behind sign-in
 * and carries customer data.
 *
 * Deliberately NOT the source of truth for authorization. `src/lib/auth/route-policy.ts` keeps its
 * own exact-match list, because deriving the security surface from an SEO list would let a copy
 * edit here make a route public. A test asserts the two agree instead.
 */
export const PUBLIC_PAGES = [
  { path: '/', changeFrequency: 'monthly', priority: 1 },
  { path: '/faq', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/privacy', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/terms', changeFrequency: 'yearly', priority: 0.3 },
] as const

/** Shown on the legal pages. Change it in the same edit as the text it dates. */
export const LEGAL_LAST_UPDATED = '2026-09-22'
