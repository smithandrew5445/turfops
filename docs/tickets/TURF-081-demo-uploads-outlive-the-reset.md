# TURF-081: visitor uploads outlive the nightly reset

Slice: demo integrity (follows TURF-036, TURF-049)
Status: done — 2026-12-21
Size: S

## Why

The nightly reset deleted a visitor's photo and info-image rows but never the files, so every image
a stranger uploaded to the public demo stayed in the bucket forever. The privacy page says demo
uploads last until the nightly reset. The bucket was keeping what the page says is gone, from
people the owner knows nothing about.

## Acceptance criteria

- [x] The S3 adapter can list a prefix, following continuation tokens, with a page cap
- [x] After the reset commits and the seeded objects are uploaded, the cron route deletes objects
      under `visits/` and `info/` that no row references
- [x] Guards: runs only on a bucket whose name contains `demo`; skips objects younger than one hour;
      refuses to run if any seeded storage key has no row; never lists another prefix
- [x] A failed listing or delete fails the run (500), and the counts are in the response
- [x] The privacy page says the reset deletes uploaded image files
- [x] Unit tests for the parse, pagination and request shape, the orphan rule and each guard, and
      the route order. Two guards were mutated to confirm the tests fail without them
- [x] Deployed: the first reset run on production listed 22 objects and deleted the 6 under the
      pre-rename keys, leaving the 16 seeded ones. A second run listed 16 and deleted 0

## Notes

The second run's response was a 500 because R2 returned HTTP 500 to one HEAD in the seeded-object
upload step, not the sweep. The object was present. A single retry on a 5xx in the upload step would
keep one vendor blip from failing a night's run. Done the same day: the reset's uploads and sweep now
share one store that retries an `unavailable` result up to twice, after 500ms and then 1s
(`src/adapters/storage/retry.ts`).
