# TURF-058: `integration/object-storage.test.ts` fails with 409 on locked bucket

Slice: Cross-cutting — test infrastructure
Status: todo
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
