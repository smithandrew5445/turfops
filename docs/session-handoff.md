# Session handoff — 2026-08-25

Where this stands, what to do first next time, and the traps that cost time in this session.

**Read this file, then `docs/roadmap.md`, then whichever ticket you pick up.** Everything below was
verified at the time of writing rather than recalled; where something is a claim rather than a check, it
says so.

---

## State

| | |
|---|---|
| Unit tests | **1581 passing** (58 files) |
| Integration tests | **65 passing, 1 failed** — the failure is `integration/object-storage.test.ts` (TURF-058, pre-existing, bucket-lock 409) |
| e2e | **127 passing** — green twice consecutively |
| typecheck / lint / `next build` | clean |
| Commits unpushed | **25+** — verify with `git log --oneline origin/main..HEAD \| wc -l`; nothing pushed, by standing instruction |
| Live demo | **https://turfops-mu.vercel.app** — running current code |
| Nightly reset cron | **installed and verified** (`0 9 * * *`, registered and enabled) |
| Open tickets | 26 (see § What to pick up) |

### The live demo URL, because this cost real time

**The demo is `turfops-mu.vercel.app`.** `turfops.vercel.app` is **an unrelated app** that happens to own
that name. I spent several turns concluding the deployment was stale and its photos broken — both wrong,
both about someone else's site.

`vercel ls` prints *deployment* URLs, which are protected and 302. The project's alias is only visible
from **`vercel alias ls`**. Start there.

---

## What shipped this session — 2026-08-25

Three launch-readiness defects from TURF-041 resolved, one strict-mode violation from TURF-046,
TURF-052 (the 12MB upload cap was unreachable), and **TURF-019 at narrowed scope** (rate limiting
— see below). **All verified green**: typecheck clean, lint clean, `npx vitest run` = **1581 passed
/ 58 files** (baseline 1576/57), `npm run test:db` = **65 passed, 1 failed** (pre-existing
bucket-lock failure, TURF-058), `npx playwright test` = 127 passed, `npm run build` clean.

### 1. Launch-readiness defect 1 — role guard (TURF-041)

`requireRole('office')` now enforced in `src/app/(office)/layout.tsx`. A crew session redirects to
`ROLE_HOME.crew` instead of seeing office chrome plus a false denial wall. `routeAccessFor`'s
`'redirect'` is finally consumed.

The `(field)` layout was deliberately NOT guarded: route-policy.ts allows office on `/today` on purpose
(a working owner runs a route).

Office denial-panel TITLES changed from "You're signed out" to "Not available for your role" across ~17
pages. The vague bodies are unchanged. FIELD pages keep "You're signed out" because there it is true (a
dead/garbage cookie).

New `e2e/role-guards.spec.ts` closes the review's meta-note — previously nothing asserted a crew session
actually LANDS somewhere else.

### 2. Defect 2 — dead links (TURF-041)

Removed `/schedule`, `/quotes`, `/invoices`, `/settings` from the office nav (was 4 of 9 = 44% failure
rate). Removed `/agreements/new` and `/properties/{id}/quotes/new`. `/visits/{id}` links in
`src/components/office/activity-thread.tsx` became non-interactive text, preserving the data.

Added styled `src/app/not-found.tsx`.

### 3. Defect 4 — stale landing-page facts (TURF-041)

Corrected in `src/app/(public)/page.tsx` with verified numbers: 1559 tests / 54 files (was 747/20), 16
ADRs (was 13), 9 migrations (was 1).

The "not built" list claimed no customer list, no property create/edit, no photo upload pipeline, no
service worker — all four exist, so it was rewritten to name what is genuinely unbuilt. The false "no
office landing page" claim is gone. The fake-looking `<dt>` "links" are restyled as plain file paths.

### 4. A regression the review missed, found by the guard

`src/app/(field)/today/page.tsx` rendered a crew-facing "Property" button to `/properties/{id}` — an
OFFICE route. Crew lacks `visit:read:all`, so it was ALWAYS broken for the only role that reads that
screen: an office-chrome denial wall before the guard, a silent bounce back to `/today` after.

TURF-018 records the intent (a crew-scoped property view, never built; `property:read:for_assigned_visit`
is granted to crew and consumed nowhere). **Deleted** — everything a crew needs at the stop (gate codes,
animals, no-salt) is already in the StandingNotesPanel on that screen.

### 5. The TURF-046 strict-mode violation in `e2e/screens.spec.ts:95` is FIXED

**The audit was right about the cause not being a weekday roll.** The real trigger:
`getByRole('listitem').filter({hasText: /Mowing.*skipped/})` matched TWO rows — the skipped visit, and a
SCHEDULED row whose reschedule disclosure legitimately says it "skips the original" (TURF-008). Now
filtered on the `Mowing status: skipped` heading.

The dropped link assertion (CORRECTION 5) was downgraded, not deleted: it now asserts
`Rescheduled to <date>, completed` against the DERIVED `HOLLEN_MAKEUP_DATE`, which is newly exported from
`src/db/seed/data.ts` so no literal date can rot.

**I broke the rendered string and watched it fail, then restored it** — worth recording, because my FIRST
break attempt edited a comment instead of the JSX and the test passed, which would have left me believing
a real assertion was vacuous.

### 6. TURF-052 — the 12MB upload cap was unreachable — CLOSED

`experimental.proxyClientMaxBodySize: 13 * 1024 * 1024` in `next.config.ts`. Next was truncating request
bodies at 10MB in middleware, before the route handler ran, so the documented 12MB cap was unreachable and
an 11MB phone photo failed with a 400 parse error instead of succeeding.

**Two bugs found and fixed while closing this:**
1. **I propagated an existing bug.** Both endpoints' `Content-Length` pre-checks compared the whole-body
   length against the FILE cap instead of `cap + MULTIPART_OVERHEAD_BYTES`. `/api/photos` already had
   this; I copied it to `/api/info-images` for AC4 parity and thereby propagated it. A file of exactly
   12,582,912 bytes — the documented limit — returned 413, and so did one 100 bytes under the cap once the
   filename was long enough. Worse, the same bytes sent chunked were ACCEPTED. Now both compare against
   cap + overhead.
2. **The refusal message was hardcoded as "under 12MB" at four sites.** AC1 requires the documented and
   enforced caps to be the same number, so changing the constant must change what callers are told. Now
   derived from `ARTICLE_IMAGE_TOO_LARGE_MESSAGE`.

**17 new tests, where previously NOTHING failed if this feature broke.** `src/config/upload-config.test.ts`
asserts the config value strictly exceeds BOTH caps plus overhead, derived from the constants so raising a
cap without raising the config fails. Boundary tests on both routes call the real exported `POST`,
including a test that builds a real multipart envelope around an at-cap payload. I verified by breaking the
production code and watching each fail.

**Measured results** (production build, real office session, real noise JPEGs):
- Exactly 12,582,912 B (documented cap): **201, stored** (was 413)
- cap−100 with 20KB filename: **201** (was 413)
- body == cap + overhead: 201; one byte over: 413
- 13.5MB and 20MB: **413** with size message, both with and without `Content-Length` (was 400 "could not be read")
- header-vs-chunked divergence: **gone**

**Corrections worth recording:**
- The ticket claimed `readCapped`'s ceiling was "unreachable". Overstated — a chunked body always reached it.
- It implied oversized bodies failed *because of* truncation. Truncation still happens (now at 13MB), but
  `readCapped` refuses BEFORE a partial envelope reaches the parser. The invariant is the ordering.
- My first config comment draft claimed truncation never occurs. That was wrong and is corrected in the code.

**Four new tickets filed:**
- **TURF-055:** `/api/photos` returns 400 for `PHOTO_NOT_AN_IMAGE` while `/api/info-images` returns 422.
  Pre-existing, but AC4's text. 422 is correct and photos should change, but it is client-visible on the
  field-facing endpoint, so `field-scout` should confirm no crew client branches on 400 first.
- **TURF-056:** The 64KB envelope allowance is a fixed constant under a growing form. Reached with a
  contrived 100KB filename, but the realistic path is added form fields. Low severity, real trajectory.
- **TURF-057:** A lying `Content-Length` yields 400, not 413. Unreachable by an honest client. Low.
- **TURF-058:** `integration/object-storage.test.ts` fails with 409 because TURF-043's bucket lock
  prevents deletion. The test needs to either target an unlocked bucket or assert the 409 as correct
  behaviour. Pre-existing, environmental. Note the irony: the test is failing because a durability
  control we added is working.

**Trap:** local measurement against a real server leaves rows in the demo DB. `e2e/photos.spec.ts:221`
asserts exactly 14 seeded photos. Two measurement passes left 21 extra rows and that spec failed with
`Expected length: 14, Received length: 35`. `npm run db:reset-demo` purges non-seeded rows.

---

## STILL BLOCKED — needs the owner, write this up prominently

### Defect 3 / TURF-044: photos are broken in production. REOPEN TURF-044.

A `sentinel` pass signed in to the live demo and fetched all 14 signed URLs: **14/14 return 404
`NoSuchKey`** (not `SignatureDoesNotMatch`, so credentials are fine and the objects are simply absent).

Bucket presence probed BY KEY: `turfops-photos` has 14/14, `turfops-demo-photos` has 0/14 — and
**production points at `turfops-demo-photos`**.

Critically, **`.env.vercel.production` is STALE and must not be trusted for S3**: it says
`S3_BUCKET=turfops-photos` on both duplicate lines, and its `S3_ACCESS_KEY_ID` starts `ec55e0fb` while
production's live signatures carry `7697d9a7`. I hypothesised the defect was stale because the env vars
changed an hour ago; the artifact refuted me.

**The fix is blocked on a credential:** local `S3_*` creds get 403 on `turfops-demo-photos` (scoped to
the other bucket), and `CLOUDFLARE_API_TOKEN` in `.env.admin` is **read-only for R2** — reads work, every
`r2 object put` returns 403/10000.

**Owner must either:**

1. Mint an R2 token with Object Read & Write on `turfops-demo-photos`, or
2. Copy the 14 objects across

Also note: the seed's `byte_size` reconciliation needs a run with working storage creds or the 14 rows
keep fabricated literals — the exact bug TURF-044 already fixed once.

**The lesson worth writing into the ticket:** TURF-044's verification was CORRECT and the environment
moved underneath it. A post-deploy check fetching one signed URL and asserting 200 would have caught this
the day the bucket changed.

### Seeding 2 binder images (TURF-041 review item 5) is blocked behind the above

Same bucket, they would 404 identically.

---

## ALSO worth filing or noting (from a redline pass, both pre-existing, neither fixed)

Two new tickets filed:

- **TURF-053** — `src/components/office/activity-thread.tsx:360` still links `?history=all`, which a
  `test.fixme` claims does not exist — same dead-link class as the four nav items just deleted. **Verify
  whether it resolves before filing**; it was flagged as speculative.
- **TURF-054** — `src/offline/use-outbox.ts:43` — `() => outbox.snapshot()` returns a fresh object each
  call, so React logs "The result of getServerSnapshot should be cached to avoid an infinite loop" on
  every field page load. A real re-render hazard on the offline banner, the one component the handoff
  says must never show a stale depth. Worth its own ticket.

Also noted: the handoff's own baseline was stale: it said 1554 tests / 53 files; the tree was already at
1559 / 54 before I changed anything.

---

## What to pick up next, in order

### 1. BLOCKED — photos are broken in production (see above)

Needs owner action. Cannot proceed until credentials are available or objects are copied.

### 2. TURF-019 — DONE AT NARROWED SCOPE (see above)

**What shipped, all three items of the audit's narrowed scope:**

1. **Generic `consume(db, key, {window, max})` primitive** in `src/lib/rate-limit/consume.ts`,
   extracted from `src/auth/rate-limit-storage.ts`. That file's atomic
   `INSERT … ON CONFLICT … DO UPDATE … WHERE … RETURNING` was ~90% generic; only the returned object
   SHAPE was Better-Auth-specific. `postgresRateLimitStorage` is now a thin wrapper over it, and the
   long comment block explaining why that file exists at all (Better Auth's `incrementOne` returning
   null on a table with no `id`, and the deny-everything hazard) is preserved — it is load-bearing
   history. Pure refactor of the auth path: zero behaviour change, existing sign-in tests untouched
   and passing. Takes `db` as a parameter rather than importing it, keeping `src/lib/` a leaf layer.

2. **Both upload routes throttled.** `/api/photos` at 20 uploads/60s, `/api/info-images` at 10/60s.
   Rationale, recorded in the code: a crew closing out a stop legitimately uploads 3-5 photos and a
   complex job 8-10 within a minute, so 20 is headroom above real field use — a too-tight limit is a
   field-usability failure, which is the same "deny-everything is worse than no limiter" hazard the
   auth limiter documents. The binder route is office-facing and not under field constraints, hence
   lower. Checked FIRST, before Content-Length, body parsing, or auth. Returns 429 with a typed
   `RATE_LIMIT_EXCEEDED` AppError and a `Retry-After` header, in each route's existing error-shape style.

3. **`rate_limits` is pruned in the existing cron** (`/api/cron/reset-demo`), beside
   `pruneExpiredSessions`, via `src/db/maintenance/prune-rate-limits.ts`. Conservative cutoff: only
   rows older than the longest window in use, so pruning can never reset a live decision.

**Plus a fix for a defect the first implementation had:**

4. **`src/lib/http/client-ip.ts` — `rateLimitKeyForRequest(request, scope)`.** Both routes had
   hand-rolled the same `x-forwarded-for` parse; two copies of a security-relevant expression is how
   they drift. The shared helper documents three things honestly, and the ticket/handoff should carry
   the first two: (a) the header is spoofable wherever no proxy strips it, so this stops a loop or a
   buggy client and is NOT an anti-abuse control against a determined attacker — a trusted-proxy
   allow-list is a phase-2 concern with a reverse proxy that does not exist yet; (b) an absent header
   collapses every caller into one shared bucket, which would throttle a whole crew as one entity — so
   **the phase-2 VPS's reverse proxy MUST set `x-forwarded-for`**
   (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` for nginx). That requirement
   belongs beside the body-size setting TURF-052 flagged for the same not-yet-existent reverse proxy
   — they should be reviewed together. (c) The shared fallback is DELIBERATE and asserted by a test: a
   per-request unique fallback would give every request a fresh counter, which is not a rate limit at
   all but a limiter that permits everything while looking configured. Failing closed was chosen over
   failing open, and the asymmetry with the sign-in path's opposite conclusion is explained by the
   crew's offline outbox — a throttled upload retries, it does not lose data.

**Tests — and note WHERE they live:**

The first implementation put four DB-touching test files in the unit suite, which broke it: 33
failures with `DATABASE_URL is not set`, and it made the previously database-free TURF-052 boundary
tests depend on Postgres and on rate-limit state. `vitest.integration.config.mts` exists precisely so
the fast suite stays ~2s and mock-only; DB tests belong in `integration/` behind `npm run test:db`.

Now: `integration/rate-limit-consume.test.ts`, `integration/prune-rate-limits.test.ts`, and
`integration/upload-rate-limiting.test.ts` run against the real scratch-database harness. The two
route test files are pure units again, with the rate limiter mocked allow-by-default and a comment
saying why so nobody removes it. `src/lib/http/client-ip.test.ts` is a pure unit test (5 tests)
covering the proxy-chain left-most rule, trimming, per-scope isolation, the shared-not-unique
fallback, and an empty-but-present header.

Break-it-and-watch-it-fail performed and verified for all of it: breaking `consume()` to always allow
failed 13 integration tests across both files; making `pruneExpiredRateLimits` return 0 failed 3;
changing the IP parse to take the last chain entry failed the proxy-chain test. Each restored after.

**Deliberately NOT built, per the `sentinel` audit — record this in the ticket as a scope decision
with reasons:**

- Throttling the geocoder: it has **no caller at all**, verified — no geocode call exists in
  `src/actions/`, property creation geocodes zero times (TURF-010 defers it). A throttle on a call
  path that does not exist is speculative.
- The per-service daily absolute cap: there are no paid API calls yet — no weather adapter exists
  (`src/adapters/` is geocoder, notifier, storage only), and no email sender is wired. A cap needs a
  bill to bound.
- Per-endpoint limits on all 30+ server actions.

Consequently several of TURF-019's acceptance criteria remain deliberately unchecked. The ticket
documents which are met, which are deferred and why, and that `sentinel`'s phase-2 sign-off item is
PARTIALLY addressed — the ticket cannot be fully closed until a paid external call actually exists.

One correction from the audit worth keeping: I worried the new `/today/info/img/<id>` route created an
**R2** cost problem. It does not — R2 Class B is ~$0.36/million. The real meters are **Neon compute and
Vercel invocations**, because `private` cache-control means the CDN can never absorb a read and each hit
runs a 2-table join. The cheap win is caching the metadata lookup in-process by image id; the row is
immutable, which is the same fact the `immutable` header already rests on.

### 3. TURF-046 — the audit is DONE; what remains is applying it — NEXT UNBLOCKED

The `redline` agent did report, after the handoff was first written. **The audit and the build-vs-dev
decision are now written into
[`docs/tickets/TURF-046-*.md`](tickets/TURF-046-the-e2e-suite-hardcodes-facts-about-a-clock-derived-seed.md)
§ The assertion audit** — every fragile assertion with its file, line, and derived replacement.

Three things from it worth knowing before you start:

- **The worst finding was not a hardcoded count.** `crew-size.spec.ts:222` wraps its only assertion in
  `if (await closed.isVisible()...)`, which is **false** on the seeded mid-route day — so
  *"the stepper is gone once the stop is closed out"* passes while asserting nothing. Fails silently
  green. Fix it deliberately or delete it.
- **This ticket's own claim about `screens.spec.ts:95` was wrong** and the audit refutes it. A weekday
  roll cannot trigger that strict-mode violation; the real trigger is re-seeding across a date rollover.
  **FIXED this session** — see § What shipped above.
- **The decision is: move e2e to `next build && next start`.** No spec asserts dev-only behaviour — there
  is no `pageerror` or `console` handler in `e2e/` at all — and dev mode currently costs the suite three
  documented workarounds. Add a `pageerror` fixture alongside the switch, then drop `expect.timeout` from
  15s back to ~7-8s.

**Already fixed from that report, so do not redo it:** a dated time bomb in the seed. `hollenMakeupId`
hardcoded `2026-06-22` while the rain-out it makes up for drifts with `TODAY` — from **2026-09-01** the
makeup would have *preceded* the skip, rendering "skipped Jun 23, rescheduled to Jun 22" on the live demo.
Now derived (`addDays(HOLLEN_RAIN_DATE, 4)`), with `src/db/seed/data.test.ts` asserting the invariant.

### 4. TURF-043 — still blocks the business instance

`sentinel`'s standing position, restated at the end of its audit: *an untested backup is not a backup,
and it will not sign off phase 2 without a restore that has actually been run.* The scripts work and a
restore was performed against the **demo**; what remains needs a VPS that does not exist — the crontab,
and a restore verified against the business database.

---

## Owner actions outstanding

- **Roll the Cloudflare management token.** Its value appeared in a working transcript on the day it was
  created (`.env.admin`).
- **Mint an R2 token with Object Read & Write on `turfops-demo-photos`** or copy the 14 objects across —
  blocks photo fix (TURF-044).
- **Commits unpushed** — check with `git log --oneline origin/main..HEAD | wc -l` rather than trusting a
  number written here. Nothing goes to GitHub without an explicit ask.
- **A VPS**, whenever phase 2 becomes real — the only thing blocking backup sign-off.

---

## Traps that cost time this session — read before debugging anything

1. **`turfops.vercel.app` is not this project.** See above. Use `vercel alias ls`.
2. **`wrangler r2 bucket info`'s `object_count` is eventually consistent.** It read 0 for over a minute
   after an object provably existed. Check existence **by key** (`FileStore.exists`); the count briefly
   agrees with "the fake store swallowed the bytes", which is a much worse failure.
3. **`.env.vercel.production` has duplicate lines.** `grep CRON_SECRET | cut` concatenates two values
   into an 89-character string that curl rejects as a header, and it looks exactly like an auth bug.
   Use `grep -m1`.
4. **The seed's `TODAY` is clock-derived.** Cross a date boundary and today's route empties out; ~10 e2e
   tests then fail on missing data, not on code. `npm run db:seed` then `npm run db:reset-demo` — the
   second purges the accumulated routes (84 rows, once, this session).
5. **A synthetic flat-colour JPEG cannot test a size cap.** It compresses to a few KB at any dimensions.
   Deterministic per-byte noise at 4200×3200, quality 88, gives ~8.8MB.
6. **Green tests are not evidence of a working screen.** A bad-anchor edit put a `<section>` inside a
   `<p>`; the e2e suite printed the hydration error as text **and passed 123/123**. Read the output.
7. **A soft delete does not fire a cascade.** This produced a live unbounded-upload loop through a cap I
   had shipped hours earlier: `MAX_INFO_ARTICLES` counted `isNull(deletedAt)` while `deleteInfoArticle`
   only sets `deleted_at`, so create → upload → soft-delete → repeat freed a slot while keeping the
   objects. Both caps now count every row ever created.
8. **`request.formData()` buffers the whole body before any check.** `readCapped`
   (`src/lib/http/read-capped.ts`) exists for this and is now shared, because the second upload endpoint
   was written without reading the first one's comment.
9. **`.env.vercel.production` is STALE for S3.** Do not trust its `S3_BUCKET` or `S3_ACCESS_KEY_ID`
   values. The file is stale from whenever the bucket was last repointed.
10. **The `.env.admin` R2 token is read-only.** Object reads work; every `r2 object put` returns
    403/10000. Blocks seeding objects to `turfops-demo-photos`.
11. **Signed URLs in HTML carry `&amp;`.** Naive extraction yields 400 InvalidArgument that looks exactly
    like a credential bug. Dedupe by object key, not by URL.
12. **"Break it and watch it fail" only proves something if you break the code path rather than a
    comment.** My first break attempt edited a comment instead of the JSX and the test passed, which
    would have left me believing a real assertion was vacuous.
13. **`middlewareClientMaxBodySize` is DEPRECATED in Next 16.3.1.** The correct key is
    `experimental.proxyClientMaxBodySize`. Setting both throws. TURF-052 originally named the deprecated
    key.
14. **Truncation still happens, contrary to initial wording.** The TURF-052 fix does not prevent
    truncation; it orders the two numbers so the route refuses BEFORE truncation corrupts the envelope.
    A config comment that claimed "truncation never occurs" was wrong.
15. **Local measurement against a real server leaves rows in the demo DB.** `e2e/photos.spec.ts:221`
    asserts exactly 14 seeded photos. Two measurement passes left 21 extra rows and that spec failed with
    `Expected length: 14, Received length: 35` — looks like a regression, is not.
    `npm run db:reset-demo` purges non-seeded rows. R2 objects are NOT deleted by a raw purge, so
    measurement runs orphan objects in the demo bucket.
16. **DB tests belong in `integration/`, not the unit suite.** The first TURF-019 implementation put four
    DB-touching test files in the unit suite, which broke it: 33 failures with `DATABASE_URL is not set`.
    `vitest.integration.config.mts` exists so the fast suite stays ~2s and mock-only. DB tests go in
    `integration/` behind `npm run test:db`.
17. **A locked R2 bucket makes delete-path tests fail with 409.** TURF-043's bucket lock on
    `turfops-photos` prevents deletion for 120 days (COMPLIANCE mode). A test that uploads then deletes
    cannot pass against a locked bucket. TURF-058 tracks it. The irony: the test is failing because a
    durability control we added is working.

### The pattern behind most of them

Three separate times this session, an **artifact** beat a hypothesis that sounded right:

- moving e2e failures looked like a data race; the Suspense skeleton was in the trace all along
- a 20MB upload returning 400 looked like my check ordering; the dev log said "truncated at 10MB"
- R2 versioning "obviously" existed; the docs had no such page
- the photo defect "obviously" was stale from an hour ago; the env file's key prefix refuted me

When something does not add up, read the log, the trace, or the vendor's documentation before
re-reasoning. And when a fix lands, **break it and watch the test fail** — that practice caught a badge
test that passed with the feature disabled, and a cap test that was measuring nothing. But break the
CODE, not a comment.

---

## Keep `.turfops/notes.log` current

`.turfops/notes.log` is the running session log that `dashboard.sh` displays. **It went unwritten from
2026-08-21 to 2026-08-25** — four days, everything from Slice 2's close through TURF-052 — and is now
backfilled from git.

The cause is worth naming so it does not recur: the log is referenced by `dashboard.sh` and by **no
document**, so nothing prompted an update and the habit simply lapsed. It is now referenced here.

**Append to it at every meaningful milestone** — a ticket closing, a defect found, a correction of an
earlier claim, a decision that needed the owner. One line per fact, `[YYYY-MM-DD HH:MM]` prefix, and
prefer the uncomfortable entries: the four most useful lines in the whole file are the ones recording
that I was wrong (R2 versioning, the two bad TURF-046 diagnoses, my own bypassable cap, and probing the
wrong site for several turns). Detail belongs in the ticket; this file is the index.

## How to pick up

```bash
cd "/Users/developer/projects/portfolio project"
npm run typecheck && npm run lint && npx vitest run     # expect 1559 passing
npm run db:reset-demo                                    # if the date has rolled over, db:seed first
npx playwright test --reporter=line                      # expect 127 passing
npx vercel alias ls                                      # confirm the live URL before probing it
```

Then read `docs/roadmap.md` for the build order and `docs/tickets/` for the 23 open items. `CLAUDE.md`
remains binding: the portability budget, the cost rules, and the job-costing spine are the three things
that shape every decision.
