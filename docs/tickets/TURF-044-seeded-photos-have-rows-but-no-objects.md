# TURF-044: seeded photos have database rows but no objects in storage

Slice: cross-cutting — demo fidelity. Small, and it is the last visibly-broken thing on the demo.
Status: todo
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

- [ ] `npm run db:seed` uploads an object for every `photos` row it writes, through the real
      `FileStore` adapter rather than a direct HTTP call
- [ ] Skipped cleanly when `S3_ENDPOINT` is unset, since storage-less is a supported state — and it
      must **say** it skipped, not silently write rows whose objects will 404
- [ ] Idempotent, like the rest of the seed: re-running does not duplicate or corrupt objects
- [ ] `npm run db:reset-demo` leaves photos resolvable, so a visitor cannot permanently break them
- [ ] Every signed URL on `/properties/[id]` resolves 200 on the deployed demo
- [ ] The placeholder is obviously a placeholder. A synthetic image that could be mistaken for a real
      service photo would make the demo *dishonest* rather than unfinished, which is worse

## Notes

Deliberately not folded into TURF-041. That ticket is about deploying; this is about what the
deployment reveals, and the fix touches the seed rather than any deployment config. Filed
2026-08-23 while verifying the live instance.

The related gap worth remembering: `photos` rows carry `source` and `uploader_user_id` (crew vs.
customer, CLAUDE.md § future direction). Seeded placeholders should all be `source: 'crew'` —
a seeded *customer* submission would imply a moderation queue that does not exist yet.
