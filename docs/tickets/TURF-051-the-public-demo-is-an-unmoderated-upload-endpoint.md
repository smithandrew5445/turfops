# TURF-051: the public demo would be an unmoderated upload endpoint on a locked bucket

Slice: cross-cutting — **blocks TURF-041 (deploy the public demo)**
Status: todo — decide before the demo credentials are published, not after
Size: S

## Why

TURF-049 shipped binder image uploads. TURF-041 will publish demo credentials on an indexed landing
page. Those two facts together make `POST /api/info-images` an upload endpoint that **anyone on the
internet can reach**, writing to a paid bucket.

That alone would be a manageable nuisance. Three specifics make it worse than it looks, and all three
were verified rather than assumed:

**1. The bucket lock covers everything and prevents deletion for 120 days.**

```
$ npx wrangler r2 bucket lock list turfops-photos
name:       liability-photos-retention
prefix:     (all prefixes)
condition:  after 120 days
```

The lock exists to protect slip-and-fall evidence (TURF-043/048). It cannot tell a liability photo from
a stranger's upload, because **`prefix: (all prefixes)`**. So garbage uploaded to the demo is
undeletable for 120 days — and R2 refuses to empty a bucket while a lock rule exists. The control that
protects the evidence is the same control that makes the junk permanent.

**2. Storage is UNBOUNDED, not capped at four images.**

`MAX_ARTICLE_IMAGES = 4` bounds one article. **Nothing bounds the number of articles.** A visitor with
`info:write` can create articles in a loop, so the real ceiling is 4 × unlimited × 12MB input. Even at
the ~150KB stored size, a script writes gigabytes overnight into a bucket that cannot be emptied.

This is the finding that upgrades this from "worth a thought" to blocking. I originally described the
risk as bounded by the per-article cap; it is not.

**3. The nightly reset deletes ROWS, not OBJECTS.**

`resetDemoDatabase` takes a database writer and has no storage adapter — deliberately, because giving
the cron route the ability to delete R2 objects is a much larger blast radius. So even a working reset
leaves every uploaded object in the bucket, unreferenced and invisible. Cleanup of the rows does not
reclaim a byte.

**And there is no rate limiting on either upload path.** Confirmed: no `rateLimit` call in
`src/actions/info.ts`, `src/app/api/info-images/route.ts`, or `src/actions/photos.ts`. Rate limiting
paid calls is TURF-019, still `todo`.

## What must NOT be the fix

**Gating the write path on `NEXT_PUBLIC_DEMO_MODE`.** `src/lib/demo/demo-mode.ts` argues against this
explicitly and the argument is correct:

> A flag that switches authorization behaviour has to be correct on both settings, which means every
> write path grows a second code path that only runs on one deployment and is therefore the path nobody
> tests.

The demo and the owner's deployment run byte-identical write logic. That property is worth more than
the convenience of a kill switch, and a misconfigured flag today can only mislabel a banner — never
grant or deny a write. Do not spend that.

## Options

**1. A separate bucket for the demo, with no lock rule.** The demo writes to `turfops-demo-photos`;
`turfops-photos` stays locked for the business instance. Nothing in the code changes — object storage
is already behind `FileStore` with the bucket coming from `S3_BUCKET`, so this is one environment
variable on the Vercel project. The lock then protects only real evidence, and the demo bucket can be
emptied whenever it gets fat.
*This is the fix for the undeletable-junk half, and it is close to free.*

**2. Cap articles per deployment.** A ceiling on total articles — say 50 — refused in
`createInfoArticle`. Bounds storage at a knowable number and is the same shape as the existing
`MAX_ARTICLE_IMAGES` check, so it is not a new mechanism. It is also honest business logic rather than
a demo special case: no real shop has 500 binder articles, so the cap is correct on both deployments.
*This is the fix for the unbounded half.*

**3. Rate-limit the upload endpoint** (TURF-019's territory). `src/auth/rate-limit-storage.ts` and the
`rate_limits` table already exist for sign-in throttling, so the storage is built. Slows a script
rather than stopping it, and it is the right long-term answer for every paid call.

**4. Teach the reset to delete objects.** Fixes the accumulation but hands the cron route object-delete
authority. Given option 1 makes the demo bucket emptyable by hand, the cost outweighs the benefit for
now — and a lifecycle rule on a lock-free demo bucket does it with no code at all.

**5. Ship TURF-041 without image authoring on the demo.** Hide the editor. Rejected: the images are the
most legible thing in Slice 3 for a hiring manager, and hiding a shipped feature to avoid a config
change is the wrong trade.

## Recommendation

**1 + 2 now, before TURF-041. 3 next. 4 probably never.**

Option 1 is an environment variable and removes the permanent-damage property entirely. Option 2 is a
handful of lines, bounds the exposure to a number, and is defensible as real business logic rather than
demo scaffolding. Together they turn "a stranger can permanently fill a bucket I pay for" into "a
stranger can fill a disposable bucket up to a known ceiling, and I can empty it".

Add a **lifecycle rule on the demo bucket** — expire objects after 30 days — since with no lock rule
there, nothing overrides it. That makes the accumulation self-correcting and needs no code.

## Acceptance criteria

- [ ] The demo writes to a bucket with **no lock rule**, separate from `turfops-photos`
- [ ] `turfops-photos` still carries `liability-photos-retention`, unchanged
- [ ] Total articles are capped, and the cap is enforced server-side in the create path
- [ ] A lifecycle rule expires demo objects, or the bucket is documented as manually emptied
- [ ] No write path branches on `NEXT_PUBLIC_DEMO_MODE` — verified by grep, not by intention
- [ ] TURF-041's checklist references this ticket, so publishing credentials cannot happen first

## Notes

Filed 2026-08-25, before publishing demo credentials. I raised this as a passing flag and then found
the article count was uncapped, which is what makes it blocking rather than advisory — the per-article
cap I had assumed was the ceiling bounds only one article.

Related: TURF-041 (blocked by this), TURF-049 (shipped the uploads), TURF-043/048 (the lock and why it
exists), TURF-019 (rate limiting), TURF-036 (why demo writes are disposable by construction).
