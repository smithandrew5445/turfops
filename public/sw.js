// THE FIELD SERVICE WORKER (TURF-027).
//
// WHY THIS FILE EXISTS. Before it, `/today` could not be reopened with the radio off at all:
// there was no cached document, so a crew who force-closed the app in a dead zone to clear a
// frozen map — something crews actually do — stood at an address with a tablet that would not
// boot. TURF-013 kept their queued WRITE safe in IndexedDB; what was missing was the SHELL, so
// they could not read their route, their gate code or their dog warning until they had signal.
//
// HAND-WRITTEN, NOT GENERATED. ~150 lines of platform API against a build-time dependency
// (Serwist/Workbox) that would own the one thing this file must get exactly right: WHAT IS
// ALLOWED INTO THE CACHE. A generated worker precaches by glob and caches navigations by
// pattern, and the failure mode of a pattern is silent over-caching — which on this project means
// an office user's `/board` with today's revenue sitting in CacheStorage on a tablet that gets
// left on a lawn. CLAUDE.md rejects dependencies that cannot be swapped without touching
// business logic; the caching POLICY here IS business logic.
//
// PORTABILITY BUDGET. Service workers are the web platform. This is a static asset served by the
// same Node server in the Docker image as on Vercel — no vendor primitive, nothing to swap in
// phase 2 (ADR-0011).
//
// ---------------------------------------------------------------------------------------------
// WHAT MAY BE CACHED, exhaustively. Anything not on this list is network-only, forever.
//
//   1. Hashed build output — `/_next/static/**`. Role-neutral JS and CSS. Cannot contain data.
//   2. Self-hosted font files. Same.
//   3. The web manifest and app icons.
//   4. The `/today` DOCUMENT, and only while the viewer this worker was told about is `crew`.
//
// WHAT IS NEVER CACHED, and why each one is called out rather than left to the default:
//
//   - EVERY OTHER NAVIGATION. `/board`, `/customers/*`, `/properties/*` — the office screens are
//     desktop and reliably connected (CLAUDE.md), so they need nothing from a cache, and they are
//     where the money is. An allowlist of exactly one path is the only version of this rule that
//     cannot rot: a new office route added next month is excluded by default rather than by
//     someone remembering to exclude it.
//   - RSC PAYLOADS AND PREFETCHES. `?_rsc=` and any request carrying the `RSC` header. A soft
//     navigation to `/board` fetches its data as an RSC payload from the same origin — caching by
//     "it's a GET and it succeeded" is precisely how revenue would end up on the device without a
//     single office PAGE ever being cached.
//   - ANYTHING NON-GET. Server Actions are POSTs; a cached mutation response is nonsense.
//   - ANYTHING CROSS-ORIGIN, and any URL under `/api/`.
//
// ADR-0013 strips money from crew responses server-side, so the `/today` document has no money in
// it to begin with. That is the first guarantee and it is not weakened here. This worker adds the
// second one the ADR does not cover, because a cache is a NEW PERSISTENCE LAYER the ADR was not
// written about: `/today` is cached only for a viewer the app has told us is `crew`, and the
// moment it tells us otherwise — an office sign-in on the shared tablet, or a sign-out — the
// route cache is deleted. See `src/offline/field-cache.ts` for the sending side.
// ---------------------------------------------------------------------------------------------

// BUMP ON ANY CHANGE TO THIS FILE. The version is in the cache names, so `activate` deletes every
// cache that is not in the current set — which is what makes a fix to the caching POLICY take
// effect on a device that is already carrying the old one, rather than being shadowed by it.
const VERSION = 'v1'

const SHELL_CACHE = `turfops-shell-${VERSION}`
const ROUTE_CACHE = `turfops-route-${VERSION}`
const META_CACHE = `turfops-meta-${VERSION}`
const CURRENT_CACHES = [SHELL_CACHE, ROUTE_CACHE, META_CACHE]

/** The ONLY document path this worker will ever store. Not a pattern — a literal. */
const CACHEABLE_DOCUMENT_PATH = '/today'

/** Where the viewer's role is remembered. A module variable is not enough: the browser kills an
 *  idle worker and restarts it on the next fetch, and a restarted worker that had forgotten the
 *  role would fall back to whatever the default was. Persisting it means the default is only ever
 *  consulted on a device that has genuinely never been told. */
const VIEWER_MARKER_URL = '/__turfops_viewer'

self.addEventListener('install', (event) => {
  // No precache list. Next's asset filenames are content-hashed and unknown to a static file, so
  // a hardcoded list would be wrong on the first deploy. Assets are cached as they are actually
  // requested instead, which means the first offline boot requires one prior online load — true
  // of any runtime strategy, and stated here so it is not mistaken for a bug.
  //
  // skipWaiting: a crew must not have to close every tab to get a corrected worker. There is no
  // long-lived client state that a mid-session swap would break — the queue is in IndexedDB and
  // owned by the page, not by this worker.
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((name) => name.startsWith('turfops-') && !CURRENT_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      )
      await self.clients.claim()
    })(),
  )
})

// ---------------------------------------------------------------------------------------------
// The viewer marker
// ---------------------------------------------------------------------------------------------

async function readViewerRole() {
  try {
    const cache = await caches.open(META_CACHE)
    const response = await cache.match(VIEWER_MARKER_URL)
    if (!response) return null
    const role = (await response.text()).trim()
    return role === '' ? null : role
  } catch {
    // A failed read must deny, never allow: returning null means "not known to be crew", and the
    // fetch handler treats that as not cacheable.
    return null
  }
}

async function writeViewerRole(role) {
  const cache = await caches.open(META_CACHE)
  if (role === null) {
    await cache.delete(VIEWER_MARKER_URL)
    return
  }
  await cache.put(VIEWER_MARKER_URL, new Response(role, { headers: { 'cache-control': 'no-store' } }))
}

/** Deletes everything that could hold data. The shell cache is deliberately KEPT: it is hashed
 *  JS and CSS with no viewer in it, and throwing it away would mean the next crew to sign in on
 *  this tablet cannot boot offline until they have had signal — a real cost for no privacy gain. */
async function purgeDataCaches() {
  await Promise.all([caches.delete(ROUTE_CACHE), caches.delete(META_CACHE)])
}

self.addEventListener('message', (event) => {
  const data = event.data
  if (typeof data !== 'object' || data === null) return

  if (data.type === 'turfops:viewer') {
    const role = typeof data.role === 'string' ? data.role : null
    event.waitUntil(
      (async () => {
        const previous = await readViewerRole()
        // ANY CHANGE OF VIEWER PURGES, not only a change away from crew. Crew A handing the
        // tablet to crew B is also a viewer change, and crew B must not open the app to crew A's
        // route — they would work the wrong addresses, which is a worse outcome than a cache miss.
        if (previous !== role) await purgeDataCaches()
        await writeViewerRole(role)
      })(),
    )
    return
  }

  if (data.type === 'turfops:purge') {
    event.waitUntil(purgeDataCaches())
  }
})

// ---------------------------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------------------------

function isShellAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icon-') ||
    /\.(?:woff2?|png|svg|ico)$/.test(url.pathname)
  )
}

/** A DOCUMENT request, as opposed to the RSC payload for the same URL. `mode === 'navigate'` is
 *  the browser's own answer to "is this a top-level page load", which is why it is used instead of
 *  sniffing the Accept header. */
function isDocumentRequest(request) {
  return request.mode === 'navigate' && request.destination === 'document'
}

function isRscRequest(request, url) {
  return url.searchParams.has('_rsc') || request.headers.has('RSC') || request.headers.has('Next-Router-Prefetch')
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (isRscRequest(request, url)) return

  if (isDocumentRequest(request)) {
    event.respondWith(handleDocument(request, url))
    return
  }

  if (isShellAsset(url)) {
    event.respondWith(handleShellAsset(request))
  }
})

/**
 * NETWORK-FIRST for the crew document, never cache-first.
 *
 * A stale route is dangerous in a specific way: if the office cancelled a visit or an account went
 * suspended, a crew reading a cached route may work a stop they must not work — the exact failure
 * the service hold exists to prevent. So the network always wins when it is there, and the cache
 * is strictly a fallback for when it is not. The remaining exposure — a genuinely offline crew
 * reading a copy from 6:12am — is answered in the UI, not here: the document carries its own
 * render time and `CachedRouteNotice` states it plainly (`src/components/field/route-freshness.ts`).
 */
async function handleDocument(request, url) {
  const mayCache = url.pathname === CACHEABLE_DOCUMENT_PATH && (await readViewerRole()) === 'crew'

  try {
    const response = await fetch(request)
    if (mayCache && response.ok && response.type === 'basic') {
      // Cloned BEFORE the body is read by the browser. Awaited rather than fire-and-forget: the
      // page it is about to render is the copy we want on disk, and a worker terminated between
      // the two would leave the crew with an older document than the one they just looked at.
      const cache = await caches.open(ROUTE_CACHE)
      await cache.put(CACHEABLE_DOCUMENT_PATH, response.clone())
    }
    return response
  } catch {
    if (mayCache) {
      const cached = await caches.open(ROUTE_CACHE).then((cache) => cache.match(CACHEABLE_DOCUMENT_PATH))
      if (cached) return cached
    }
    return offlineFallbackResponse()
  }
}

/** CACHE-FIRST, and safe to be: these URLs are content-hashed, so a hit is byte-identical to what
 *  the network would return and a changed file is a different URL. */
async function handleShellAsset(request) {
  const cache = await caches.open(SHELL_CACHE)
  const cached = await cache.match(request)
  if (cached) return cached

  try {
    const response = await fetch(request)
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone())
    return response
  } catch (cause) {
    // A missing chunk is not something a fallback page can paper over. Rethrow so the browser
    // reports the real failure rather than rendering a half-hydrated screen.
    throw cause
  }
}

/**
 * The last resort: a navigation failed and there is nothing cached for it.
 *
 * Inline HTML, no external asset, because by definition nothing can be fetched. It states what is
 * true and nothing else — no route data, no money, no reassurance it cannot back up. The dark
 * palette matches `.scheme-field` so a crew does not get a white flash at 4am.
 */
function offlineFallbackResponse() {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline</title>
<style>
  :root { color-scheme: dark }
  body { margin:0; min-height:100dvh; display:grid; place-items:center; padding:2rem;
         background:#060f0a; color:#f2f5f3;
         font-family: system-ui, -apple-system, sans-serif; text-align:center }
  h1 { font-size:1.5rem; margin:0 0 .75rem }
  p { margin:0 0 1.5rem; max-width:34ch; line-height:1.5; color:#b9c4bd }
  a { display:inline-block; min-height:48px; min-width:48px; padding:.85rem 1.5rem;
      background:#ffd400; color:#1a1a00; font-weight:700; border-radius:.25rem;
      text-decoration:none }
</style></head><body>
<main>
  <h1>No connection</h1>
  <p>This screen has not been saved to the tablet yet. Any work you already logged is still stored on this device and will send itself when you are back in range.</p>
  <a href="/today">Open today&rsquo;s route</a>
</main>
</body></html>`,
    {
      status: 503,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    },
  )
}
