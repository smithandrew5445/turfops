# TURF-044: seeded photos have database rows but no objects in storage

Slice: cross-cutting — demo fidelity. Small, and it is the last visibly-broken thing on the demo.
Status: done — 2026-08-23
Size: S

## Why

`src/db/seed/` writes 14 rows into `photos`, each with a `storage_key` — and **never uploads any
bytes**. Verified: nothing under `src/db/seed/` imports a `FileStore` or calls `put`.

Found on the first working deployment (TURF-041). The property page renders **16 correctly signed R2
URLs**, and fetching one returns:

```
404 NoSuchKey
```

That error is the good news buried in a bug: `NoSuchKey` rather than `SignatureDoesNotMatch` proves
SigV4 signing, the credentials, the endpoint and the bucket are all correct. The only thing missing
is the object itself.

**Why it looks worse than it is.** CLAUDE.md's own reasoning about photos applies here: on a
liability record, a broken image reads as *lost evidence* rather than as an unconfigured demo. A
hiring manager clicking a property sees 16 broken images and concludes the upload feature does not
work — when in fact `uploadVisitPhoto` and `/api/photos` do work, and are covered by tests. This is
the second time the same illusion has appeared: TURF-022 shipped with the property page passing no
`fileStore` at all, so **no** photo rendered.

## What it is not

Not a credential problem, not a signing problem, and not the in-memory fallback. `S3_ENDPOINT` is
set on the deployment, so `/api/photos` uses the real store; the round-trip test in
`integration/object-storage.test.ts` passes against this bucket.

## Options, with a recommendation

1. **Generate placeholder images at seed time and upload them** — a solid-colour JPEG per photo,
   sized like a real phone photo after transcoding (~300KB), captioned as seeded. **Recommended.**
   It exercises the real upload path (so the seed proves the adapter works), the demo looks finished,
   and it needs no binary assets in the repo. `sharp` is already a dependency and can synthesise
   them.
2. **Commit a handful of real photos** to the repo and upload those. Best-looking demo; adds binary
   files to a repo that currently has none, and finding license-clean lawncare photos is a task in
   itself.
3. **Render a deliberate placeholder in the UI when an object is missing.** Cheapest, but it puts
   demo-shaped logic into a production render path, which is the kind of thing that outlives its
   reason.

Option 1 keeps the seed honest — the rows and the objects are created by the same run, so they cannot
drift — and it means the demo reset restores photos along with everything else.

## Acceptance criteria

- [x] `npm run db:seed` uploads an object for every `photos` row it writes, through the real
      `FileStore` adapter rather than a direct HTTP call
- [x] Skipped cleanly when `S3_ENDPOINT` is unset, since storage-less is a supported state — and it
      must **say** it skipped, not silently write rows whose objects will 404
- [x] Idempotent, like the rest of the seed: re-running does not duplicate or corrupt objects
- [x] `npm run db:reset-demo` leaves photos resolvable, so a visitor cannot permanently break them
- [x] Every signed URL on `/properties/[id]` resolves 200 on the deployed demo
- [x] The placeholder is obviously a placeholder. A synthetic image that could be mistaken for a real
      service photo would make the demo *dishonest* rather than unfinished, which is worse

## Done — 2026-08-23

Option 1, as recommended. Four files:

| File | Role |
|---|---|
| `src/adapters/storage/placeholder.ts` | The seam: `PlaceholderRenderer`, the banner text, the hue function |
| `src/adapters/storage/sharp-placeholder.ts` | The only implementation. Renders an SVG and rasterises it |
| `src/db/seed/photo-objects.ts` | Renders and uploads one object per row, skipping keys already present |
| `src/db/seed/index.ts` | Calls it **after the commit**, prints a line, exits non-zero on a real failure |

**Why a seam for one implementation.** Rendering text means `sharp`, and
`src/adapters/storage/sharp-transcoder.ts` claims to be the only file in the repo that may import
it. Rather than quietly falsify that claim from inside `src/db/seed/`, the native binding stays in
`src/adapters/storage/` and the seed depends on an interface. That is also what the portability
budget asks for — a swap away from sharp touches one directory.

**The placeholder announces itself.** Diagonal hazard stripes, a hue derived deterministically from
the storage key, the caption, the key itself, and a banner reading
`SEEDED PLACEHOLDER — NOT A REAL SERVICE PHOTO`. The visual grammar matters at thumbnail size, where
the text is unreadable: a viewer scrolling a property page must be able to tell these are not
photographs **without clicking one**. A convincing synthetic image attached to a timestamped snow
visit would make the demo dishonest rather than unfinished.

**Uploads happen after the transaction commits, deliberately.** Object storage cannot enlist in a
Postgres transaction, so no ordering makes the row and the object atomic — only one failure mode is
preferable. Rows-then-objects fails to a row whose object 404s, which the read path already handles
by rendering no URL. Objects-then-rows fails to an orphaned object nothing references and nothing
will ever clean up.

### Two bugs found while verifying, both invisible to the tests that existed

**1. The second seed run left every row's `byte_size` wrong.** The row upsert rewrites `byte_size`
from the hand-written literal in `src/db/seed/data.ts` on *every* run. So run two restored all
fourteen fabricated sizes and then skipped the upload as already-present — leaving the objects
correct and every row wrong. Found by querying the deployed database, not by a test: the object was
78394 bytes and the row claimed 233190. Fixed by reconciling on the skip path too, measuring the
stored object rather than re-rendering it.

**2. The nightly reset would have un-fixed the ticket on a timer.** `resetDemoDatabase` re-upserts
the seed's own rows nightly and cannot reach object storage, so it would restore the literal over
the measured value every night. `byte_size` is now deducted from the restore's update set
(`PHOTO_PRESERVED_COLUMNS`). Confirmed against the live deployment *before* deploying the fix — the
reset ran and all fourteen sizes reverted, which is the defect reproducing rather than a test
asserting it might.

The second is the more interesting one. It is the same shape as the class this project keeps
rediscovering: a value written by a path that can see the world, restored by a path that cannot.

### Verified against the live deployment

```
photos: 14  fully verified: 14
```

Each row checked for HTTP 200, JPEG magic bytes, byte size matching the column, and
`content-type` matching `photos.content_type`. Separately, all four photos on Marge Hollen's
property page fetched through the page's own signed URLs.

One self-correction worth recording: my first sweep of the page reported 8 URLs with 4 failing on
HTTP 400. **My extraction was the bug** — each key appears twice in the HTML, once truncated in the
RSC payload with its signature cut off. Deduping by object key gave 4 keys, all 200. The same
mistake as the `grep` that returned two `CRON_SECRET` lines during TURF-041.

### One incidental fix

`tsconfig.json` now maps `server-only` to Next's compiled empty shim. `server-only` is a marker
package with no standalone install — Next aliases it inside its own bundler, and both Vitest configs
already alias it for the same reason. `tsx` did not, so the seed could not import any `server-only`
module. That had been latent: nothing in the seed reached the storage adapter until now.

### Tests

30 new unit tests across three files: `sharp-placeholder.test.ts` (12, against the **real** sharp
binding — a mocked renderer would assert only that we called our own mock), `photo-objects.test.ts`
(16), `demo-reset.test.ts` (4, and the first coverage `resetDemoDatabase` has ever had).

`demo-reset.test.ts` asserts the preserved-column set rather than running the reset:
`resetDemoDatabase` takes a Drizzle writer and the integration harness speaks raw postgres-js, so a
real round-trip is more work than this ticket. **What that leaves unverified** is the actual UPDATE
statement's column list. Two of the four tests exist for the failure modes that follow from the
weaker assertion: a typo'd column name would silently preserve nothing, and preserving a
visitor-editable column like `caption` would let defacement survive the reset forever.

## Notes

Deliberately not folded into TURF-041. That ticket is about deploying; this is about what the
deployment reveals, and the fix touches the seed rather than any deployment config. Filed
2026-08-23 while verifying the live instance.

The related gap worth remembering: `photos` rows carry `source` and `uploader_user_id` (crew vs.
customer, CLAUDE.md § future direction). Seeded placeholders should all be `source: 'crew'` —
a seeded *customer* submission would imply a moderation queue that does not exist yet.
