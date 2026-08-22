# TURF-022: Photo upload has a schema, an adapter, and no pipeline

Slice: 1 — TURF-005's remaining half
Status: **done** — shipped in f95ca3c. `src/actions/photos.ts` (server-side bytes, magic-byte
sniffing, size cap enforced twice, mandatory re-encode, EXIF GPS stripping verified on the OUTPUT
bytes, server-generated keys, object-then-row ordering with orphan cleanup) plus
`src/app/api/photos/route.ts`, which exists because Server Actions cap bodies at 1MB and a phone
photo is ~4MB. Verified end to end against real Postgres and a live bucket.
**It also fixed a defect that made the whole feature invisible**: the property page passed no
`fileStore`, so `derivePhotos` signed no URL, every photo came back with `url: null`, and the render
sites correctly dropped all of them — including the 14 seeded ones. Nothing errored and nothing
logged; the page just quietly had no pictures, which for a feature whose point is liability evidence
on a snow visit is the worst shape of defect.
Size: M

## Why
`photos` is a real table with `storage_key`, `content_type`, `byte_size`, `uploader_user_id`,
`source: crew | customer`, and `moderation_status`. The S3-compatible `FileStore` adapter exists
and presigns read URLs, which the property record already uses. What does not exist is **any way
to put a photo in**: no upload action, no route handler, no resize, no compression, no
content-type verification.

CLAUDE.md states the cost rule plainly — "Compress and resize images on upload (phone photo ≈ 4MB
→ target ≈ 300KB)". That rule has no implementation and, until now, no ticket. `sharp` is present
in `node_modules` as a Next dependency but is not used by any of our code.

Found by `redline` on its third pass while auditing what TURF-005 actually delivered.

## The failure this prevents
Two failures, and the second is worse.

**Cost:** a crew uploads 12 photos a day at 4MB each across a season. That is roughly 14GB rather
than the ~1GB the 300KB target implies, on a storage bill budgeted at a few dollars a month, plus
the mobile data to send them from a truck on a metered plan.

**Security:** `content_type` is a column the client would supply. Trusting it means an
attacker-controlled string decides how the browser renders a stored object, and an upload endpoint
that does not verify the actual bytes is a stored-XSS and content-smuggling path. The customer
portal (CLAUDE.md, known future direction) makes this an *untrusted external upload* — which is
exactly why `source` and `moderation_status` already exist on the table.

## Acceptance criteria
- [ ] An upload path that authorizes first (`photo:write`), validates with Zod, and returns
      `Result` (ADR-0002, ADR-0003)
- [ ] Bytes are sniffed to determine the real type; the client's `content_type` is never trusted.
      Reject anything that is not an allowed image type
- [ ] Resize and re-encode server-side to hit the ~300KB target, and store the derived
      `byte_size` from what was actually written, not from what was claimed
- [ ] EXIF handled deliberately: strip location unless we intend to keep it, and record the
      decision. A photo of a customer's house carrying GPS coordinates is a privacy question, not
      a metadata detail
- [ ] `uploader_user_id` and `source` set from the session, never from the request body
- [ ] A crew upload lands `approved`; a `customer`-source upload lands `pending` and does not
      appear in the property's evidence thread until moderated — the read path already filters
      on this
- [ ] Upload size is bounded before the bytes are read into memory
- [ ] A failed upload does not leave an orphaned row, and a failed insert does not leave an
      orphaned object
- [ ] Tests: an oversized file is rejected, a renamed non-image is rejected on its bytes, a 4MB
      input lands near 300KB, and a customer upload is invisible until approved

## Notes
The read side is done and degrades correctly — `derivePhotos` renders a photo with no URL rather
than failing the page, which I verified. This ticket is the write side only.

Field capture UX (camera vs library, offline queueing of a pending upload) interacts with
TURF-013's offline write queue; a queued photo is the largest thing that queue will ever hold.
