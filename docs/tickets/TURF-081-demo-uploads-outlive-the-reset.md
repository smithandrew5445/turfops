# TURF-081: visitor uploads outlive the nightly reset

Slice: demo integrity (follows TURF-036, TURF-049)
Status: review — 2026-12-21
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
- [ ] Deployed: one authorized reset run lists the bucket (proves the list signature) and deletes the
      orphans, including the objects under the pre-rename keys
