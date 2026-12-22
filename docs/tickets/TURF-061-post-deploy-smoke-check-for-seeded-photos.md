# TURF-061: post-deploy smoke check for seeded photos

Slice: cross-cutting — reliability, demo integrity
Status: done — 2026-12-22. Run against production after the reset fixes (TURF-079/080): PASS, 200 image/jpeg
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
- [x] Fails loudly (non-zero exit, visible output) if the photo is broken
- [x] Does not depend on local `.env` — local credentials point at a different bucket (`turfops-photos`),
      while production points at `turfops-demo-photos`. That difference is the entire bug class.
- [x] Can run manually post-deploy and could be wired into a GitHub Actions workflow later (not in scope for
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

## Resolution — 2026-12-21 (built; one criterion unverified)

`npm run smoke:photos` (`scripts/smoke-deployed-photos.ts`); pass another deployment as the first
argument. It:

1. signs in through `/api/auth/sign-in/email` as the public demo office account
2. walks `/properties` (up to 20 property pages) until one renders a signed URL. It does not look up
   a seeded id, because the deployed seed can lag `main` and a stale id would fail for the wrong reason
3. extracts the URL with TURF-063's `extractSignedUrls`, which throws if the escaping was not fully
   undone
4. fetches it and requires `200 image/*`

It reads no `.env` and is run without `--env-file`, so local credentials cannot stand in for the
deployment's. Exit code 0 only on a loaded photo, otherwise 1 with the reason printed. Each failure is
named: 429 (wait ten seconds), 403 (origin check, AUTH_URL mismatch), NoSuchKey (empty bucket, the
TURF-044 regression), and no signed URLs anywhere (S3 unset on the deployment).

**Verified locally, failure path only:** against a local production build it signed in, walked all 14
properties, and exited 1 with the "S3 is unset" message, which is correct for a machine with no R2
values. **The pass path has not been run.** It needs a deployment with storage, which means
production, and running it there was left for the owner to ask for. Run
`npm run smoke:photos` after the next deploy and record the result here before closing.
