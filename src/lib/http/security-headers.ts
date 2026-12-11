// SECURITY RESPONSE HEADERS — split by WHEN each one can be known.
//
// STATIC headers do not depend on configuration, so `next.config.ts` sets them on every response
// at build time. The CONTENT-SECURITY-POLICY cannot be static: property photos render as presigned
// URLs pointing straight at the object store (src/db/queries/properties.ts), so `img-src` must
// name the `S3_ENDPOINT` origin. `headers()` in next.config is evaluated at BUILD time, and the
// Docker image is built without secrets on purpose (portability budget rule 2) — a build-time CSP
// would ship an image whose photos are all blocked on the VPS. So the proxy builds the CSP per
// request, from the runtime environment, and Vercel and Docker behave the same.

/**
 * Headers that are the same for every response on every host.
 *
 * - `X-Frame-Options: DENY` duplicates CSP `frame-ancestors 'none'` for browsers that predate it.
 *   Clickjacking is the concrete threat: the office screens are one-click write surfaces
 *   (reorder a route, cancel a visit) behind a session cookie.
 * - `Permissions-Policy` turns off what the app does not use. Photo capture is a plain file input,
 *   which needs no camera permission. GEOLOCATION IS OFF until geofenced arrival capture exists;
 *   that feature must change `geolocation=()` to `geolocation=(self)` or it will fail silently.
 * - HSTS without `includeSubDomains` or `preload`: both commit every subdomain of whatever domain
 *   phase 2 lands on, which is the owner's call when that domain exists, not this file's.
 *   Browsers ignore HSTS over plain http, so it is harmless on localhost.
 */
export const STATIC_SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    // Recognised features only: Chrome logs an unknown one (e.g. the retired `interest-cohort`)
    // as a console ERROR on every page, which the e2e fixture rightly fails on.
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
]

export type CspInput = {
  /** `S3_ENDPOINT` as configured, or undefined when object storage is not set up. */
  storageEndpoint: string | undefined
  /** React needs `eval` in development for its error overlays; never in production. */
  isDevelopment: boolean
  /** Only an https request may be told to upgrade its subresources. */
  isHttps: boolean
}

/**
 * The origin presigned photo URLs are served from, or null when it cannot be derived.
 *
 * Null rather than a throw: an unset or malformed endpoint already means photos cannot load, and a
 * proxy that threw would take down every page, including sign-in, over a storage misconfiguration.
 */
export function storageOrigin(endpoint: string | undefined): string | null {
  if (endpoint === undefined || endpoint.trim() === '') return null
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * The Content-Security-Policy for a page response.
 *
 * `'unsafe-inline'` IN script-src IS A DELIBERATE TRADE, not an oversight. Next injects inline
 * scripts (the RSC payload), so a script policy without it needs a per-request nonce — and a nonce
 * forces every page to render dynamically, including the public pages that are prerendered today.
 * The thing a strict script policy defends against is injected markup, and this codebase renders
 * no user-supplied HTML at all: `dangerouslySetInnerHTML` appears once, on the FAQ's JSON-LD built
 * from constants, and the info binder is plain text by design (src/domain/info/parse-body.ts).
 * Everything else here still binds: no plugins, no foreign scripts, styles, fonts, connections or
 * frames, no <base> hijack, no form posting off-site, and no framing of the app by anyone.
 * Revisit with nonces if rich text or any third-party script is ever added.
 */
export function buildContentSecurityPolicy(input: CspInput): string {
  const photos = storageOrigin(input.storageEndpoint)

  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", "'unsafe-inline'", ...(input.isDevelopment ? ["'unsafe-eval'"] : [])]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // blob: is the upload preview before a photo is sent; data: is inline SVG placeholders.
    ['img-src', ["'self'", 'blob:', 'data:', ...(photos === null ? [] : [photos])]],
    ['font-src', ["'self'"]],
    // The service worker ignores cross-origin requests (public/sw.js), and every upload passes
    // through our own routes, so nothing in the browser talks to the object store except <img>.
    ['connect-src', ["'self'"]],
    ['worker-src', ["'self'"]],
    ['manifest-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'none'"]],
  ]

  const policy = directives.map(([name, sources]) => `${name} ${sources.join(' ')}`)
  if (input.isHttps) policy.push('upgrade-insecure-requests')
  return policy.join('; ')
}
