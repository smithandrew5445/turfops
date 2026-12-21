# TURF-079: the nightly reset uploads no photo objects

Slice: demo integrity (follows TURF-044, found by TURF-061's smoke check)
Status: done — 2026-12-21
Size: S

## Why

`npm run smoke:photos` against production on 2026-12-21 failed: the first seeded photo it found
returned `NoSuchKey`. The nightly reset (`/api/cron/reset-demo`) restores the seed's photo rows but
never uploaded their objects. Only a hand-run `npm run db:seed` did. The seed is clock-derived, so
the rows can carry keys no earlier run uploaded, and the demo shows broken photos until someone
reseeds by hand.

## Acceptance criteria

- [x] After the reset transaction commits, the route uploads every seeded photo and info image whose
      object is missing, using the seed's own idempotent upload (HEAD first, skip if present)
- [x] A failed upload makes the route return 500, with the counts in the body
- [x] An unconfigured bucket is still a success, as it is for the seed
- [x] Unit test: `src/app/api/cron/reset-demo/route.test.ts`, verified red on the old route
- [x] Deployed: a reset run uploaded 14 photos and 2 info images, and `npm run smoke:photos` passes against production (200 image/jpeg)
