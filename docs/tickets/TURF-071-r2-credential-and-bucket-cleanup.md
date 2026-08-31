# TURF-071: unrevoked R2 tokens, and 235 stray objects in the phase-2 bucket

Slice: infrastructure / housekeeping
Status: open — found 2026-08-31 while staging a laptop backup.
Size: S. No code changes. Two Cloudflare clicks and a bucket cleanup.

## What was found

Three **active** R2 Account API tokens exist, and only one is in use:

| Token name | Bucket | Issued | Access Key ID | In use? |
|---|---|---|---|---|
| `R2 Account Token` | `turfops-demo-photos` | Aug 26 | unknown | one of these two |
| `R2 Demo Account Token` | `turfops-demo-photos` | Aug 25 | unknown | is `612191…` |
| `R2 Admin Account Token` | `turfops-photos` | Aug 22 | `ec55e0…` | **no** |

Both key pairs were probed against their buckets with a hand-signed SigV4 `ListObjectsV2`.
Both returned **HTTP 200**. Neither is dead.

`.env` holds `612191…` → `turfops-demo-photos` (142 objects). That is the live pair, confirmed.

`.env.vercel.production.STALE-DO-NOT-USE` holds `ec55e0…` → `turfops-photos` (235 objects).
**The file name is wrong**: its `DATABASE_URL`, `AUTH_SECRET` and `CRON_SECRET` are byte-identical
to the live `.env`, and its R2 keys still authenticate. It is not stale, it is a live credential
under a name that says to ignore it — which is how a key nobody thinks is active stays active.

## Why it is not urgent

Every token is scoped to two R2 buckets on a personal account. None can reach Neon, Vercel, or
anything else. The buckets hold seeded demo photos and development spillover — no customer data and
no PII. The realistic worst case is someone reading or overwriting demo JPEGs, or running up storage
against a free tier.

The part that DID matter is already handled: the credential file was about to be uploaded to Google
Drive as plaintext and instead went up inside a gpg-encrypted archive.

## What to do

1. **Delete `R2 Admin Account Token`.** Unambiguous — the `turfops-photos` / Aug 22 row is identified
   by its BUCKET, so no Access Key ID is needed. Nothing in the app should reach that bucket.
2. **Then re-run the liveness probe against `.env`.** It must still return HTTP 200. That proves the
   right token was deleted rather than a lookalike.
3. **The demo-bucket duplicate is DEFERRED, and here is why.** Cloudflare shows an Access Key ID only
   at creation time, so the two `turfops-demo-photos` tokens cannot be told apart in the dashboard.
   Resolving it means deleting one and probing: if `.env` still authenticates, the leftover is gone;
   if it does not, mint a fresh token and paste two values into `.env` and Vercel (~5 minutes).
   Left alone deliberately until someone wants to spend that.
4. **Delete both local files once (1) is done:** `.env.palette.tmp` and
   `.env.vercel.production.STALE-DO-NOT-USE`. Neither is in the backup archive.

## The 235 objects in `turfops-photos`

Development spillover from before the demo bucket existed — the app was pointed at the phase-2
bucket and wrote real content to it:

- `_healthcheck/` — 8 files, 33 bytes each, Aug 22–26. Storage-adapter round-trip probes.
- `info/` — shop-binder article images, ~300KB each.
- `visits/` — visit photos.

**Check the object lock rule before attempting deletion.** The cost rules describe the phase-2 bucket
as carrying a 120-day lock with no lifecycle expiry, which is precisely why the demo bucket was split
out. If that lock is in place, these objects cannot be removed until their locks lapse, and the
honest answer is to leave them and note the date they become deletable.

This is the reason the separate-demo-bucket decision exists, so it is worth recording that the split
happened AFTER content had already landed in the wrong bucket rather than before.
