# TURF-058: `integration/object-storage.test.ts` fails with 409 on locked bucket

Slice: Cross-cutting — test infrastructure
Status: **resolved environmentally, NOT fixed** — and the distinction is the point.
`npm run test:db` is 88/88 green because `.env` now points `S3_BUCKET` at the UNLOCKED
`turfops-demo-photos` rather than the locked `turfops-photos`. AC1 is unmet: the test still
uploads-then-deletes and asserts success, so **it will fail again the day the bucket is repointed**
— it neither targets an explicitly-unlocked bucket by design nor asserts the 409. Status corrected
2026-08-27; do not read the green suite as this being done.
Size: S
Owner: `conduit` (storage adapter), `sentinel` (durability controls)

## Why

`npm run test:db` reports **65 passed, 1 failed**. The single failure is
`integration/object-storage.test.ts` and is PRE-EXISTING and environmental, not a regression.

Cause: TURF-043's bucket lock on `turfops-photos` prevents deletion for 120 days (object lock
set to COMPLIANCE mode). A test that uploads then deletes cannot pass against a locked bucket:
R2 delete returns **409** because the lock is working.

Verified by stashing all work (including untracked files) and re-running: it fails identically.

## The irony worth recording

The test is failing because a durability control we deliberately added is working as designed.

## Acceptance criteria

- [ ] The test either targets an unlocked bucket, or asserts the 409 as the expected, correct
      behaviour of a locked bucket
- [ ] `npm run test:db` passes cleanly with no environmental failures

## Notes

Found during TURF-019 verification. Pre-existing — no code change in TURF-019 touched the storage
adapter or its tests.
