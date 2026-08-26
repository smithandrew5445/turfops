# TURF-044: seeded photos have database rows but no objects in storage

Slice: cross-cutting — demo fidelity. Small, and it is the last visibly-broken thing on the demo.
Status: **DONE — closed 2026-08-26** — all 14 seeded photos now render in production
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

## Production defect — 2026-08-25

**Photos are broken in production. All 14 seeded signed URLs return 404 `NoSuchKey`.** Found by a
`sentinel` pass while fixing TURF-041's launch-readiness defects.

### Evidence — the bucket matrix

Fetched all 14 signed URLs from https://turfops-mu.vercel.app by role: **14/14 return 404 `NoSuchKey`**
(not `SignatureDoesNotMatch`, so credentials are fine and the objects are simply absent). Probed bucket
presence BY KEY using the `FileStore` adapter:

| Bucket | Objects present | Environment points here |
|---|---|---|
| `turfops-photos` | **14/14** ✓ | local `.env` |
| `turfops-demo-photos` | **0/14** — empty | production |

**Production points at the wrong bucket** — `turfops-demo-photos` was created for TURF-051 (the storage
cap / separate demo bucket work) and never seeded with objects. The seed locally reports "14 already
present" because it reads `.env`, which points at `turfops-photos`.

### The stale environment file — DO NOT TRUST `.env.vercel.production` for S3 variables

`.env.vercel.production` in the repo says `S3_BUCKET=turfops-photos` on BOTH duplicate lines (the second
from TURF-051's addition), and its `S3_ACCESS_KEY_ID` starts `ec55e0fb`. Production's live signatures
carry `7697d9a7` — **the file is stale and must not be trusted** for S3 configuration.

I initially hypothesised the defect was env drift from an hour ago; the artifact refuted me. The file is
stale from whenever the bucket was last repointed.

### Owner action required — BLOCKED on credentials

Local `S3_*` credentials get 403 Forbidden on `turfops-demo-photos` (scoped to the other bucket).
`CLOUDFLARE_API_TOKEN` in `.env.admin` is **read-only for R2** — reads work, but every `r2 object put`
returns 403/10000.

**Fix requires the owner to either:**

1. Mint an R2 token with Object Read & Write on `turfops-demo-photos`, or
2. Copy the 14 objects from `turfops-photos` to `turfops-demo-photos` via Cloudflare dashboard

Also note: the seed's `byte_size` reconciliation needs a run with working storage credentials or the 14
rows keep fabricated literals — the exact bug TURF-044 already fixed once (see § Two bugs found).

### The lesson worth recording

TURF-044's verification on 2026-08-23 was CORRECT: "14 fully verified" against the live deployment, all
200, all matching JPEG magic bytes and `byte_size`. **The environment moved underneath it.** A post-deploy
check fetching one signed URL from production and asserting HTTP 200 would have caught this the day the
bucket changed.

**Verification is a point-in-time artifact, not a persistent state.** When an environment variable changes,
features verified against the old value become unverified under the new one.

## Resolution — 2026-08-26

**The blocker is resolved; all 14 seeded photos now render in production.**

### What happened

The owner minted a new R2 **S3-compatible access key pair** (stored in `.env.admin` as `ACCESS_KEY_ID` and
`SECRET_ACCESS_KEY` — note NOT the `S3_*` names). Confirmed WRITE and DELETE scope on `turfops-demo-photos`
via `scripts/probe-r2-scope.ts`.

All 14 seeded photo objects were uploaded to `turfops-demo-photos` (production's actual bucket) using the
seed's own `uploadSeededPhotoObjects` with the real `sharp` renderer and the real S3 adapter — so the bytes
are what the rows describe. Result: **14 uploaded, 0 already present**, which is itself proof the bucket was
genuinely empty (a wrong-bucket run reports "14 already present").

Verified by key individually via the adapter's `exists`, never by `object_count` (eventually consistent; read
0 for over a minute after an object provably existed).

### Verified in production

Signed in to https://turfops-mu.vercel.app as office, fetched signed URLs off a real property page — **200
`image/jpeg`** with real byte counts (75087, 67318, 69132). Confirmed three independently; the sentinel pass
confirmed all 14.

**`byte_size` reconciles exactly** on all 14 rows (65,477–78,647 B), matching both the objects and
production's `content-length`. The fabricated ~233KB literals the ticket records as a past bug were already
fixed and did not recur.

### A trap worth recording prominently

Extracting signed URLs from the page requires unescaping BOTH `&amp;` (HTML) **and `&`** (the RSC payload's
JSON escaping). My first extraction yielded a URL with 1 query param instead of 6 and returned
`400 InvalidArgument` — which looks exactly like a credential failure and is not. Check the param count (a
valid signed URL has 6 `X-Amz-*` params) before believing a 400.

### Also worth recording

The production sign-in POST returns **403 `MISSING_OR_NULL_ORIGIN`** without an `Origin` header. That is
Better Auth's CSRF origin check working correctly on production — a good finding, not a defect, and useful to
know for anyone scripting against the live app.

### Two things that must NOT be closed with this ticket

1. **`.env.vercel.production` has been RETIRED.** It said `S3_BUCKET=turfops-photos` while production served
   `turfops-demo-photos`, and every key was duplicated so `grep | cut` concatenated two values into something
   curl rejects as a header. It misled two separate investigations this session. It is now renamed to
   `.env.vercel.production.STALE-DO-NOT-USE` beside a `.env.vercel.production.README` explaining why and
   pointing at `npx vercel env ls production` / `vercel env pull` as the source of truth. Recorded in
   `docs/session-handoff.md` § Traps.

2. **A new ticket (TURF-061) has been filed for a post-deploy smoke check.** This is the ticket's own
   unimplemented lesson and it is the real fix: TURF-044's 2026-08-23 verification was CORRECT and the
   environment moved underneath it. Nothing today prevents a recurrence — the nightly reset cron cannot reach
   object storage, so if the bucket is repointed again the demo silently reverts to 14 broken images and
   **no test fails**. A check that signs in against the deployed URL, fetches ONE signed URL and asserts 200
   would catch it the day it happens. Size S. Must run against the DEPLOYED app, not locally, since local
   `.env` points at a different bucket — that difference is the entire bug class.

### Environment state corrections

**The `ACCESS_KEY_ID`/`SECRET_ACCESS_KEY` pair now has write scope.** Do not trust any documentation that
still says the R2 token is read-only — that was true of the Cloudflare API token but not of the S3-compatible
access key pair.

**But the `CLOUDFLARE_API_TOKEN` is still INVALID** (Cloudflare returns "Invalid API Token"; it is 53 chars
where a real API token is 40), so `wrangler` does not work. The LEAKED token in the transcript is still the
only working Cloudflare API credential and has NOT been deleted. That remains an open owner action.
