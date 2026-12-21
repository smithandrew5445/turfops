# TURF-080: the nightly demo reset has failed since about 2026-08-31

Slice: demo integrity (follows TURF-036)
Status: done — 2026-12-21
Size: S

## Why

Running `/api/cron/reset-demo` on production on 2026-12-21 returned 500: deleting a non-seeded
visit hit `photos_visit_id_visits_id_fk` (`on delete restrict`). The visit was
`hollen-mow-makeup-2026-06-26`. The Hollen make-up visit's key comes from a date derived from today,
so its id changes as the clock moves. The photo on it has a fixed id. The purge kept the photo
(seeded id) and could not delete the old visit under it, so the reset rolled back every time.
Working back from that date, the photo row was last written around 2026-08-31. Every scheduled run
since then has probably failed, so visitor edits to the demo have not been undone.

## Acceptance criteria

- [x] Before purging visits, the reset deletes seeded photos the database holds on a different visit
      from the seed's. The restore inserts them again on the right visit
- [x] Reproduced on a scratch database (a seeded photo moved onto the stale make-up visit): the reset
      failed with the production error before the fix and completes after it
- [x] Unit tests for `seededPhotosOnMovedVisits`, including the real make-up photo
- [x] Deployed: the reset on production returned 200 twice in a row. The first run purged 26 stale visits and 73 status events
