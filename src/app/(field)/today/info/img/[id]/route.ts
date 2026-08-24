import { createFakeFileStore } from '@/adapters/storage/fake'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import type { FileStore } from '@/adapters/storage/types'
import { requirePermission } from '@/auth/guard'
import { getArticleImageForRead } from '@/db/queries/info'

// SERVING A BINDER ARTICLE IMAGE FROM OUR OWN ORIGIN (TURF-048).
//
// ============================================================================
// WHY NOT A PRESIGNED URL, WHICH IS WHAT THE VISIT PHOTO THREAD USES
// ============================================================================
//
// This is the load-bearing decision of the increment, and it is a deliberate divergence from
// `derivePhotos` in src/db/queries/properties.ts. A presigned R2 URL would be less code and it would
// silently break the thing TURF-047 just fixed.
//
// `public/sw.js` line 301:
//
//     if (url.origin !== self.location.origin) return
//
// A presigned URL points at `<account>.r2.cloudflarestorage.com`, so the service worker's fetch handler
// RETURNS BEFORE ANY CACHING POLICY RUNS. Article images could never be cached. And relaxing that
// origin check would not help: a presigned URL carries `X-Amz-Signature` and a 15-minute expiry, so
// the cache key rotates on every render and dies within the quarter hour.
//
// The consequence is the failure this slice's own notes name twice — provably cached, functionally
// useless. A crew in a dead zone opens a pinned article and gets the text with broken images. An
// article whose instruction IS a diagram is then no better than the article whose instruction is
// "watch the video", which the schema already calls out as not existing at 4am with no signal.
//
// So: same origin, stable path, no signature, authorization on every read. What that buys —
//
//   1. THE WORKER CAN SEE THE REQUEST. Necessary for offline images, and it is the only item on this
//      list that is strictly required. Note that increment 3 ships as option B (TURF-049): images are
//      NOT cached yet and the badge says "Text saved on this device" instead of promising more. This
//      route is what keeps upgrading to option A a worker change rather than a rewrite.
//   2. A STABLE CACHE KEY. No signature means the URL for an image is the same every render, so a
//      cache entry stays valid instead of expiring.
//   3. AUTHORIZATION WE CONTROL, on every read, which is what the presigned URL was buying with its
//      expiry. Better: a presigned URL, once handed out, works for anyone who has it until it expires.
//   4. OUR OWN `cache-control`, re-emitted below.
//
// The cost is that the bytes traverse our server on read rather than going R2-direct. At three crews
// and 15–40 articles that is trivially affordable, and it is the same trade `uploadVisitPhoto`'s
// decision 1 already made in the other direction on the write side, for the same stated reason: scale
// here is knowable rather than hypothetical.
//
// ============================================================================
// WHY THE PATH HAS NO FILE EXTENSION
// ============================================================================
//
// `/today/info/img/<id>`, not `/today/info/img/<id>.jpg`, and this is a booby-trap defence rather than
// a style choice. `public/sw.js` has:
//
//     /\.(?:woff2?|png|svg|ico)$/.test(url.pathname)   // isShellAsset → CACHE-FIRST
//
// Matched assets are served cache-first with NO viewer-role check and no pin check. That is safe today
// only because nothing same-origin serves user content at those extensions. If this route ended in
// `.jpg`, the obvious-looking one-token "fix" for offline images would be to add `jpe?g` to that
// regex — which would cache every same-origin JPEG, for every viewer, with no pin check. An
// extension-less path means that mistake is not available. Cache-first is also simply wrong for this
// content: an unpinned image must stop being readable, and cache-first would serve a retracted diagram
// forever.
//
// ============================================================================
// WHY IT LIVES UNDER `/today`
// ============================================================================
//
// `route-policy.ts` has `FIELD_PREFIXES = ['/today']`, prefix-matched, so this path is already
// authorized for crew AND office (a working owner runs a route) with NO EDIT to the authorization
// surface. That is the same argument the crew binder reader itself made, in a file whose own comments
// explain how one refactor of a `startsWith` could become a total bypass. It also keeps the service
// worker's caching scoped inside the subtree it already knows about, so "a new office route is
// excluded by default" survives.

export const runtime = 'nodejs'

/**
 * The store, per request. Falls back to the in-memory fake when object storage is unconfigured, which
 * is the state of local development until an R2 bucket exists — matching `api/photos/route.ts`.
 *
 * The fake forgets between requests, so a `get` will miss and this returns 404. That is the honest
 * outcome: the row exists and the bytes do not.
 */
function resolveFileStore(): FileStore {
  try {
    return createS3FileStore(s3ConfigFromEnv())
  } catch {
    return createFakeFileStore()
  }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  // AUTHORIZE FIRST, before the id is even read. `info:read`, the same permission the binder reader
  // uses — an image is part of the article, so anyone who may read the article may read its images, and
  // nobody else. The proxy also guards `/today`, but this route does not rely on that: a route handler
  // that trusts the proxy is one matcher edit away from being public.
  const auth = await requirePermission('info:read')
  if (!auth.ok) {
    // 403 rather than a redirect. This endpoint is consumed by an `<img>`, and an HTML sign-in page
    // returned as image bytes renders as a broken image with a confusing 200.
    return new Response(null, { status: 403 })
  }

  const { id } = await context.params

  // THE ROW IS THE AUTHORIZATION BOUNDARY FOR *WHICH* IMAGE. The query filters to a published,
  // crew-visible, un-deleted article for a crew viewer — so a crew cannot fetch an image belonging to
  // an office-audience draft about pricing by guessing its id. The id itself is a random uuid, but
  // "unguessable" is not an access control.
  const image = await getArticleImageForRead(id, { role: auth.data.role })
  if (image === null) return new Response(null, { status: 404 })

  const store = resolveFileStore()
  const object = await store.get(image.storageKey)
  if (!object.ok) {
    // The row exists and the bytes do not — an unconfigured store, or an object deleted out from under
    // us. 404 rather than 500: there is nothing here, and nothing the caller can retry.
    return new Response(null, { status: 404 })
  }

  return new Response(object.data.body as BodyInit, {
    status: 200,
    headers: {
      // The stored type, which is always `image/jpeg` — the transcoder writes one format, chosen by us
      // from a one-element set rather than derived from attacker-supplied bytes.
      'content-type': image.contentType,
      'content-length': String(object.data.body.byteLength),
      // IMMUTABLE, AND SAFE TO BE. The key carries a random component per upload and an edit creates a
      // new row with a new id, so this URL's bytes never change. `private` keeps it out of any shared
      // cache — a binder image is not public, and the same header is set on the object itself.
      'cache-control': 'private, max-age=31536000, immutable',
      // Belt and braces against content sniffing: the browser must treat this as the declared type and
      // not sniff its way to something executable.
      'x-content-type-options': 'nosniff',
    },
  })
}
