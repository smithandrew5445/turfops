# TURF-048: binder images must be served from our own origin, not by presigned URL

Slice: 3 — a constraint on increment 3 (images), found before writing any of it
Status: **mostly done** — the same-origin unsigned route shipped at
`src/app/(field)/today/info/img/[id]/route.ts`, authorized with `requirePermission`, and the render
component takes no presigned URL. **The ADR is still unwritten**: the reasoning for diverging from
the photo read path lives only in a route comment, and this ticket asked for it in
`docs/decisions/`. Status corrected 2026-08-27 — the read component the old line said to decide
*before* has been written, and the decision was in fact made.
Size: M

## Why

The visit photo thread serves images by **presigned R2 URL** (`derivePhotos` in
`src/db/queries/properties.ts`, via `fileStore.getSignedUrl(key, 900)`). Reusing that pattern for
binder article images looks like the obvious, cheap choice. It would silently break the thing TURF-047
just fixed.

`public/sw.js:301`:

```js
if (url.origin !== self.location.origin) return
```

A presigned URL points at `https://<account>.r2.cloudflarestorage.com`, so the fetch handler **returns
before any caching policy runs**. The worker cannot cache article images, and could not be made to
safely even if the origin check were relaxed: a presigned URL carries `X-Amz-Signature` and a 15-minute
expiry, so a cache entry would be keyed by a URL that is dead within the quarter hour and never
requested again.

The consequence is the failure mode this slice's own notes name twice — **provably cached, functionally
useless.** A crew in a dead zone opens a pinned article and gets the text with broken images. An article
whose instruction *is* a diagram (how to thread the weed eater head) is then no better than the article
whose instruction is "watch the video", which `src/db/schema/info.ts` already calls out as not existing
at 4am with no signal.

And the badge goes dishonest again. `resolveOfflineBadgeState` says "Saved on this device" based on the
cached **document**. With uncached images that claim is false in exactly the way TURF-047 existed to
stop — one layer down, which is why it would not have been caught by TURF-047's own tests.

## The fix

Serve article images from **our own origin** under a stable path — a route handler that authorizes and
then streams `fileStore.get`, e.g. `/today/info/<slug>/images/<imageId>`.

That buys four things, and the first is the only one that is strictly necessary:

1. **Same-origin**, so the worker sees the request at all.
2. **A stable URL with no signature**, so a cache entry stays valid instead of expiring in 15 minutes.
3. **Authorization on every read**, which is what the presigned URL was buying and which we now control.
4. `cache-control: private, max-age=31536000, immutable` re-emitted on our own response — the upload
   path already sets this on the object.

Cost: image bytes traverse our server on read instead of going R2-direct. At three crews and 15–40
articles that is trivially affordable, and it is the same trade `uploadVisitPhoto` already made in the
other direction on the upload side, for the same reason — the scale here is knowable rather than
hypothetical.

## What is already settled and must NOT be reopened

- **`info_article_images` exists**, shipped in migration `0006_slice3_information_section.sql`. The
  nullable-`photos.visit_id` alternative was considered and rejected in the schema module comment, on
  FK posture: `photos.visit_id` is `onDelete: 'restrict'` because a timestamped driveway photo is
  slip-and-fall evidence, while `info_article_images.article_id` is `cascade` because a diagram of a
  trimmer head is not. A shared table has to pick one. Same argument as roles-not-`is_admin`.
- **No third `source` value.** `photos.source` and `moderation_status` encode a **trust boundary**
  (customer uploads are untrusted requests needing moderation), not an authorship label. An article
  image has exactly one possible author — someone holding `info:write`, which is office-only — so
  `source: 'office'` would be a column with one legal value forever and a moderation workflow with no
  queue. `info_article_images` correctly omits both.

## The trap next door: do NOT extend `isShellAsset`

`public/sw.js:276`:

```js
function isShellAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icon-') ||
    /\.(?:woff2?|png|svg|ico)$/.test(url.pathname)
  )
}
```

Matched assets are served **cache-first with no viewer-role check and no pin check** — which is safe
today only because nothing same-origin serves user content at those extensions.

The moment article images are served same-origin at a path ending `.jpg`, the obvious-looking one-word
fix is to add `jpe?g` to that regex. **That would cache every same-origin JPEG cache-first, for every
viewer, with no pin check** — the exact over-caching posture the file's header says it hand-rolls the
policy to avoid. It is a one-token change that silently deletes both gates.

Two defences, and take both: serve images from an **extension-less** path so the regex cannot match
them by accident, and leave `isShellAsset` alone. Cache-first is also simply wrong for this content —
an unpinned image must stop being readable, and cache-first would serve a retracted diagram forever.

## The scope question this forces, which is NOT mine to answer

**Does "Saved on this device" require the images too?**

- **Strict:** yes. `resolveOfflineBadgeState` takes a fourth input (still three states — its own comment
  says only one combination may produce the reassuring answer). Requires the worker change below.
- **Loose:** the text is saved, images may not be, and the badge says so. Defensible **only** if
  increment 3's product rule is "an article's text must be complete without its images" — which is
  exactly the rule the `video_provider`/`video_id` columns already impose. Skips the worker change
  entirely, and is reversible into the strict version later *provided the serving path is same-origin
  from the start*.

That is why this ticket is filed as a constraint rather than folded into increment 3: the serving
decision is cheap now and expensive once a presigned URL is baked into the render component and the e2e
suite.

## If the strict answer wins: the worker change

One new branch, structurally identical to the pinned-slug rule already in `cacheKeyFor`:

```
an image request is cacheable iff:  viewer is crew
                                    AND path matches the image prefix exactly (no nesting)
                                    AND the id is on a list the app announced
```

Same fail-closed default, same worker-holds-its-own-allowlist posture, same `META_CACHE` persistence for
the idle-restart reason. `getPinnedInfoPaths` grows a sibling returning image ids for pinned articles;
`pruneUnpinned` reconciles images too — which it **must**, because an unpinned-because-wrong article's
diagram is exactly as retracted as its text.

Two specifics worth deciding deliberately:

- **A third cache (`turfops-media-v<n>`), not `ROUTE_CACHE`.** These are bytes, not documents, and
  `pruneUnpinned` currently filters route-cache keys by path prefix — one cache holding two key shapes
  makes both prune loops harder to read. A separate cache keeps them trivial. It must be added to
  `purgeDataCaches` (it holds crew-visible content, so it purges on viewer change; unlike `SHELL_CACHE`,
  which is deliberately kept).
- **`VERSION` must bump**, and `ROUTE_CACHE_NAME` is mirrored in `src/offline/field-cache.ts` with
  `service-worker-policy.test.ts` asserting the two agree (TURF-047). A new cache name needs the same
  guard or the same drift becomes possible again.

## Acceptance criteria

- [ ] Article images are served same-origin from a stable, unsigned path, with authorization on the read
- [ ] No presigned URL reaches a binder render component
- [ ] The badge's claim is true of whatever it claims — either images are cached, or the wording is
      narrowed to the document and the product rule "text is complete without images" is written down
- [ ] Whatever ships is covered by `service-worker-policy.test.ts` against the real `sw.js`, and any new
      duplicated cache name carries a drift guard
- [ ] An ADR records why this diverges from the visit-photo read path — the reason is a service-worker
      boundary and will be invisible in six months

## Notes

Filed 2026-08-24 from `blueprint`'s survey, before any increment-3 code existed. Both load-bearing
claims independently verified: the same-origin early return at `public/sw.js:301`, and
`info_article_images` present in migration 0006.

The byte pipeline itself **is** reusable and was built to be — steps 5–8 of `uploadVisitPhoto` (buffer
check, magic-byte sniff, EXIF read, mandatory transcode, GPS re-assert) are general and want extracting
into `src/adapters/storage/`. `buildVisitPhotoKey` is not general and wants a `buildInfoImageKey`
sibling in the same module. Note the visit key is date-prefixed so a season can be lifecycle-expired as
one prefix; an article image has no season and should not copy that.

One transcoder caveat: its envelope (2048px, q78 mozjpeg) is tuned for *evidence* legibility. A
screenshot or a line diagram with text rings badly at q78. If increment 3 needs that, it is an output
profile parameter on `transcode`, not a second transcoder — flagged, not pre-solved.

Related: TURF-047 (the badge this protects), TURF-027 (the worker), ADR-0011 (adapters, and image
optimization tied to the platform already listed as accepted unavailability).
