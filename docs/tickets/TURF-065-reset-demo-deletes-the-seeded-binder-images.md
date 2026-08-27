# TURF-065: reset-demo deletes the seeded binder images and never restores them

**Status:** **done** — 2026-08-27. `info_article_images` moved from the blanket delete into
`PURGE_ORDER` with its seeded ids, and into the restore list, so a reset now reports
`restored info_article_images  2 rows`. The regression case was verified explicitly: a NON-seeded
image uploaded onto a seeded article is still purged.
**Size:** XS
**Filed:** 2026-08-27
**Depends on:** None

## Problem

`npm run db:reset-demo` purges **every** row in `info_article_images` and restores none, so the two
seeded binder images vanish until `npm run db:seed` is run again. Observed 2026-08-27:

```
purged   info_article_images             2 rows
```

…and no matching `restored info_article_images` line, because the table is absent from the restore
list in `src/db/destructive/demo-reset.ts`.

## This is a condition the code predicted, not an oversight

`demo-reset.ts:99-110` explains why the blanket delete was correct when it was written: a
visitor-uploaded image attached to a **seeded** article cascades from nothing the purge removes, so
there was no way to clean it other than deleting all of them. At the time the seed owned no images,
so deleting all of them cost nothing.

The comment states its own exit condition verbatim:

> "If the seed ever DOES own images, this must become a `PURGE_ORDER` entry instead. The test in
> `seeded-ids.test.ts` enforces that every table is in one list or explicitly exempt, so the
> exemption entry is where that decision stays visible."

**TURF-049 seeded 2 binder images, so that condition is now met.** The blanket delete has quietly
become wrong.

## Why it matters beyond tidiness

The nightly cron (`/api/cron/reset-demo`, `0 9 * * *`) runs this reset against the live demo. So every
morning the demo loses its binder images and does not get them back — `db:seed` is not part of the
cron. Anyone opening `/today/info` or `/info/[slug]` on the public demo after 9am sees articles with
missing images, which is a visible defect on the portfolio piece.

**Checked 2026-08-27 16:20 UTC: the demo database currently HAS both image rows — but that proves
nothing, because I re-ran `db:seed` against it about an hour earlier.** Today's 09:00 UTC cron had
already run by then, so the count was restored by hand, not by the system. The honest state is
"unverified in the wild": confirm by reading the count the morning after a cron run with no
intervening seed, or by reading the cron's own log output.

## What to do

1. Move `info_article_images` out of the special-cased blanket delete and into `PURGE_ORDER`, with its
   seeded ids from `src/db/seed/info-image-data.ts`, so the purge deletes only NON-seeded images.
2. Add it to the restore list so the seeded rows come back in the same transaction.
3. Update the exemption entry in `src/db/destructive/seeded-ids.ts` — `seeded-ids.test.ts` requires
   every table to be in one list or explicitly exempt, so this is where the decision stays visible.
4. Delete the now-obsolete part of the `demo-reset.ts` comment and replace it with what is now true.

## Acceptance criteria

- [ ] `npm run db:reset-demo` reports `restored info_article_images  2 rows`
- [ ] A NON-seeded image (uploaded through the UI onto a seeded article) is still purged — the case the
      blanket delete existed for must not regress
- [ ] `seeded-ids.test.ts` passes with the table in `PURGE_ORDER` rather than exempt
- [ ] Verified by running reset-demo WITHOUT a following seed and confirming `/info/[slug]` still
      renders both images

## Notes

- The R2 objects are still not deleted by the purge, and that stays true and stated
  (`demo-reset.ts` explains why the reset takes no storage adapter: the cron route would then be able
  to delete R2 objects, which is a much larger blast radius). This ticket is only about the rows.
- Found while diagnosing TURF-064 (a date roll orphaning seeded rows), because `db:reset-demo` is the
  remedy for that one and this surfaced in its output.
