// THE PAGE'S SIDE OF THE SERVICE-WORKER CONTRACT (TURF-027).
//
// Two messages, and the worker (`public/sw.js`) understands nothing else:
//
//   { type: 'turfops:viewer', role }   — who is signed in on this device now. Any CHANGE purges the
//                                        route cache, including crew-A-to-crew-B.
//   { type: 'turfops:pinned', slugs }  — which binder articles the crew may keep for a dead zone
//                                        (Slice 3). The worker stores the list and prunes any cached
//                                        article no longer on it.
//   { type: 'turfops:purge' }          — delete everything cacheable that could hold data. Sent on
//                                        sign-out.
//
// WHY THE ROLE IS PUSHED FROM THE PAGE RATHER THAN READ BY THE WORKER. A service worker cannot read
// a session: it sees requests and responses, and inferring "this looks like an office user" from a
// response body is exactly the kind of pattern-matching ADR-0013 rejects for money redaction. The
// page already knows the answer authoritatively — the server told it — so it states it.
//
// FAIL CLOSED. Every function here is best-effort and silent on failure, because a browser without
// service-worker support (or a crew tablet in private mode) must still run the app. The failure
// direction is the safe one: a worker that never hears 'crew' never caches the route document at
// all, so the degraded state is "no offline boot", never "an office user's data on disk".

const VIEWER_MESSAGE = 'turfops:viewer'
const PINNED_MESSAGE = 'turfops:pinned'
const PURGE_MESSAGE = 'turfops:purge'

// MIRRORS `public/sw.js`, WHICH CANNOT BE IMPORTED. A service worker is a separate script with its own
// global scope; there is no module boundary between it and this file. So these two constants are
// duplicated by necessity rather than by choice, and `service-worker-policy.test.ts` asserts they still
// agree with the shipped worker source — see `readCachedInfoSlugs` for what breaks if they drift.
export const ROUTE_CACHE_NAME = 'turfops-route-v2'
export const INFO_PATH_PREFIX = '/today/info/'

export const SERVICE_WORKER_URL = '/sw.js'
export const SERVICE_WORKER_SCOPE = '/'

function isSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
}

/**
 * Registers the worker and tells it who is signed in.
 *
 * `updateViaCache: 'none'` so the browser never serves a stale `sw.js` from its own HTTP cache — a
 * corrected caching POLICY has to be able to reach a device that is already carrying the old one,
 * and an HTTP-cached worker script is the classic way that fix silently does not ship.
 *
 * `/sw.js` SITS BEHIND THE PROXY, which is fine but worth knowing. `src/proxy.ts`'s matcher excludes
 * `_next/static` and image extensions, not `.js`, so an UNAUTHENTICATED request for `/sw.js` gets a
 * 307 to `/sign-in` — verified against the deployment. It never matters in practice because this
 * function only ever runs from a rendered `/today`, so the request carries the session that just
 * authorized that page, and the browser fetches a worker script with credentials by default.
 *
 * It WOULD matter if the worker were registered from a public page, or fetched without credentials:
 * registration fails on an HTML redirect where a script was expected, and the catch below swallows
 * that by design — so the symptom would be "offline simply does not work", with nothing logged.
 * Registering only from the crew screen is what keeps that true (field-cache-registrar.tsx has a
 * separate and stronger reason for the same placement).
 */
export async function registerFieldCache(role: string): Promise<void> {
  if (!isSupported()) return
  try {
    const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL, {
      scope: SERVICE_WORKER_SCOPE,
      updateViaCache: 'none',
    })
    // The role goes to the ACTIVE worker, and `ready` is what guarantees there is one — on a first
    // ever load the registration is still `installing`, and `postMessage` to a null controller is
    // dropped silently. Dropping it would mean the very first `/today` load is not cached, so the
    // crew's first offline boot after install would fail for no visible reason.
    void registration
    const ready = await navigator.serviceWorker.ready
    ready.active?.postMessage({ type: VIEWER_MESSAGE, role })
  } catch {
    // Registration fails on http:// origins other than localhost, in some private modes, and where
    // a policy blocks workers. None of those should break the screen.
  }
}

/**
 * Tells the worker the viewer changed, without re-registering.
 *
 * Called on every `/today` render, not only on a change, because the worker is the one that knows
 * what it previously heard — it compares and purges. A page that tried to detect the change itself
 * would need its own persistent memory of the last viewer, which is a second source of truth for
 * the fact that matters most here.
 */
export async function announceViewer(role: string): Promise<void> {
  if (!isSupported()) return
  try {
    const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE)
    registration?.active?.postMessage({ type: VIEWER_MESSAGE, role })
  } catch {
    // Best effort. See the header note on failing closed.
  }
}

/**
 * Tells the worker which binder articles may be kept for offline reading (Slice 3).
 *
 * SENT AS SLUGS, AND THE WORKER STILL DECIDES. The server has already filtered to published,
 * crew-visible, pinned rows (`getPinnedInfoPaths`), but the worker re-checks the viewer role and only
 * stores documents whose slug is on this list — a page is not permitted to name a cacheable path. Two
 * independent gates, same as the route document.
 *
 * SENT ON EVERY FIELD RENDER, not only when the list changes, for the reason `announceViewer` gives:
 * the worker is the side that knows what it last heard, so the page's only job is to keep telling it
 * the truth. That also means an UNPINNED article is dropped promptly — which matters, because an
 * article is often unpinned precisely because it is wrong.
 *
 * The order matters and is the caller's responsibility: the viewer must be announced FIRST, because
 * the worker refuses a pinned list from a non-crew viewer and a purge on viewer change would discard
 * a list written before it.
 */
export async function announcePinnedArticles(slugs: readonly string[]): Promise<void> {
  if (!isSupported()) return
  try {
    const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE)
    registration?.active?.postMessage({ type: PINNED_MESSAGE, slugs: [...slugs] })
  } catch {
    // Best effort. A dropped list means nothing new is pinned — the fail-closed direction.
  }
}

/**
 * WHICH BINDER ARTICLES ARE ACTUALLY ON THIS DEVICE (TURF-047).
 *
 * Returns the slugs the worker is currently holding a cached document for. Reads CacheStorage
 * DIRECTLY from the page rather than asking the worker, and that is the point: the whole reason this
 * function exists is that `is_offline_pinned` is a statement of INTENT and the badge was presenting it
 * as a statement of FACT. Routing the question through a `postMessage` would reintroduce the same gap
 * — the worker may be idle, the reply may not come, and the badge would be guessing again.
 *
 * The cache name is reconstructed from the worker's own version constant, which is duplicated here and
 * has to be: `public/sw.js` is a separate script with no module boundary to import across. The
 * duplication is covered by `src/offline/service-worker-policy.test.ts`, which loads the REAL worker
 * source and asserts the names agree — a version bump in one file and not the other would otherwise
 * make this silently return nothing, and "nothing is saved" is exactly the wrong lie for this badge to
 * tell in the other direction.
 *
 * Returns an EMPTY SET on any failure, including no CacheStorage at all. The badge treats that as
 * "cannot confirm" and says so, rather than claiming either state.
 */
export async function readCachedInfoSlugs(): Promise<ReadonlySet<string>> {
  try {
    if (typeof caches === 'undefined') return new Set()
    const cache = await caches.open(ROUTE_CACHE_NAME)
    const keys = await cache.keys()
    const slugs = new Set<string>()
    for (const request of keys) {
      const path = new URL(request.url).pathname
      if (!path.startsWith(INFO_PATH_PREFIX)) continue
      const slug = path.slice(INFO_PATH_PREFIX.length)
      if (slug !== '' && !slug.includes('/')) slugs.add(slug)
    }
    return slugs
  } catch {
    return new Set()
  }
}

/**
 * SIGN-OUT PURGE. Deletes the cached route document and the viewer marker.
 *
 * WHY THIS IS NOT OPTIONAL: the crew tablet is shared and gets handed over at the shop. A cached
 * `/today` left readable after sign-out is a route sheet — addresses, gate codes, an animal warning
 * — available to whoever picks the tablet up next without signing in at all. It has no money in it
 * (ADR-0013 keeps money off crew responses server-side, and this worker will not cache any other
 * document), but a customer's gate code is not public either.
 *
 * WHAT HAPPENS WHEN SIGN-OUT IS ATTEMPTED OFFLINE, which is a real case at a shop with no signal:
 * THE PURGE STILL HAPPENS. It is a local CacheStorage delete and needs no network. The SESSION
 * teardown is the part that needs the server, and that is the correct thing to leave queued —
 * whereas leaving the cache for "when we have signal" would leave the data readable during exactly
 * the window the handover happens in. So the order is: purge locally first, then ask the server.
 * The worst case is a device whose local copy is gone while its cookie is still technically valid,
 * which costs one online page load and leaks nothing.
 *
 * The IndexedDB outbox is deliberately NOT purged here. It holds the crew's own unsent work, and
 * discarding a completion because someone signed out is the data loss TURF-013 exists to prevent.
 */
export async function purgeFieldCache(): Promise<void> {
  if (!isSupported()) return
  try {
    const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE)
    registration?.active?.postMessage({ type: PURGE_MESSAGE })
  } catch {
    // Best effort through the worker. The direct fallback below is what makes the purge reliable.
  }

  // BELT AND BRACES, and the reason is specific: if the worker is dead, unregistered or was never
  // activated, the message above goes nowhere while the caches it wrote are still on disk. Deleting
  // them straight from the page needs no worker at all.
  try {
    if (typeof caches === 'undefined') return
    const names = await caches.keys()
    await Promise.all(
      names
        .filter((name) => name.startsWith('turfops-route-') || name.startsWith('turfops-meta-'))
        .map((name) => caches.delete(name)),
    )
  } catch {
    // Nothing further to try, and a failed purge must not block the sign-out itself.
  }
}
