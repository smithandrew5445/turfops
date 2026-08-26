# TURF-061: post-deploy smoke check for seeded photos

Slice: cross-cutting — reliability, demo integrity
Status: todo
Size: S

## Why

TURF-044 was verified green on 2026-08-23: all 14 seeded photos returned HTTP 200 with correct byte counts.
On 2026-08-25, **all 14 were broken in production** — the environment had moved underneath the verification.
The bucket was repointed from `turfops-photos` to `turfops-demo-photos`, the new bucket was empty, and **no
test failed**.

The nightly reset cron (`/api/cron/reset-demo`) deletes database rows but cannot reach object storage, so if
the bucket is repointed again the demo silently reverts to 14 broken images and no automated check will
detect it.

**Verification is a point-in-time artifact, not a persistent state.** A post-deploy smoke check is the real
fix.

## Acceptance criteria

- [ ] A check that runs against the **DEPLOYED app** (not locally) signs in to
      https://turfops-mu.vercel.app, fetches ONE signed URL for a seeded photo, and asserts HTTP 200
- [ ] Fails loudly (non-zero exit, visible output) if the photo is broken
- [ ] Does not depend on local `.env` — local credentials point at a different bucket (`turfops-photos`),
      while production points at `turfops-demo-photos`. That difference is the entire bug class.
- [ ] Can run manually post-deploy and could be wired into a GitHub Actions workflow later (not in scope for
      this ticket)

## Notes

The check does not need to fetch all 14 photos — one is sufficient. If one signed URL returns 200, the
credentials are valid, the bucket is reachable, and the seed has run. A broken bucket would return 404
`NoSuchKey` on every key.

**Must run against the deployed URL, not locally**, since local `.env` points at a different bucket — that
difference is the entire bug class.

This is TURF-044's own unimplemented lesson, recorded in that ticket's § Resolution.

## Future direction (not in scope now)

A full post-deploy check could also verify:
- Sign-in returns 200 (not 500, not 403 missing-origin without bypass)
- At least one property renders (asserts the demo database is seeded and reachable)
- The nightly reset cron is registered and enabled (check via Vercel API)

But for now, checking ONE photo is the minimal smoke test that would have caught the TURF-044 regression the
day it happened.
