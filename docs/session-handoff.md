# Session handoff — 2026-08-26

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
| e2e | **127 passing** — green repeatedly; suite now runs against a production build |
| typecheck / lint / `next build` | clean |
| Commits unpushed | **25+** — verify with `git log --oneline origin/main..HEAD \| wc -l`; nothing pushed, by standing instruction |
| Live demo | **https://turfops-mu.vercel.app** — running current code |
| Nightly reset cron | **installed and verified** (`0 9 * * *`, registered and enabled) |
| Open tickets | 27 (TURF-044 closed 2026-08-26; TURF-061, TURF-062, TURF-063 filed 2026-08-26) |

### The live demo URL, because this cost real time

**The demo is `turfops-mu.vercel.app`.** `turfops.vercel.app` is **an unrelated app** that happens to own
that name. I spent several turns concluding the deployment was stale and its photos broken — both wrong,
both about someone else's site.

`vercel ls` prints *deployment* URLs, which are protected and 302. The project's alias is only visible
from **`vercel alias ls`**. Start there.

---

## What shipped this session — 2026-08-26

Three launch-readiness defects from TURF-041 resolved, one strict-mode violation from TURF-046,
TURF-052 (the 12MB upload cap was unreachable), **TURF-019 at narrowed scope** (rate limiting),
**TURF-046 CLOSED** (e2e-on-production-build AND assertion audit both complete), **TURF-054
CLOSED** (outbox snapshot fresh on every call), and **TURF-044 CLOSED** (all 14 seeded photos now
render in production). **All verified green**: typecheck clean, lint clean,
`npx vitest run` = **1581 passed / 58 files** (baseline 1576/57), `npm run test:db` = **65 passed,
1 failed** (pre-existing bucket-lock failure, TURF-058), `npx playwright test` = **127 passed** (run
twice consecutively, both green), `npm run build` clean.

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

### 7. TURF-044 — seeded photos now render in production — CLOSED 2026-08-26

**The blocker is resolved; all 14 seeded photos now render in production.**

The owner minted a new R2 **S3-compatible access key pair** (in `.env.admin` as `ACCESS_KEY_ID` and
`SECRET_ACCESS_KEY` — note NOT the `S3_*` names). Confirmed WRITE and DELETE on `turfops-demo-photos` via
a new `scripts/probe-r2-scope.ts`.

All 14 seeded photo objects were uploaded to `turfops-demo-photos` (production's actual bucket) using the
seed's own `uploadSeededPhotoObjects` with the real `sharp` renderer and the real S3 adapter — so the bytes
are what the rows describe. Result: **14 uploaded, 0 already present**, which is itself proof the bucket was
genuinely empty (a wrong-bucket run reports "14 already present").

Verified by key individually via the adapter's `exists`, never by `object_count` (eventually consistent; read
0 for over a minute after an object provably existed).

**Verified in production:** signed in to https://turfops-mu.vercel.app as office, fetched signed URLs off a
real property page — **200 `image/jpeg`** with real byte counts (75087, 67318, 69132). Confirmed three
independently; the sentinel pass confirmed all 14.

**`byte_size` reconciles exactly** on all 14 rows (65,477–78,647 B), matching both the objects and
production's `content-length`. The fabricated ~233KB literals the ticket records as a past bug were already
fixed and did not recur.

**A trap worth recording prominently**, because it caught me *after* being warned about it: extracting signed
URLs from the page requires unescaping BOTH `&amp;` (HTML) **and `&`** (the RSC payload's JSON escaping). My
first extraction yielded a URL with 1 query param instead of 6 and returned `400 InvalidArgument` — which
looks exactly like a credential failure and is not. Check the param count (a valid signed URL has 6 `X-Amz-*`
params) before believing a 400.

**Also worth recording:** the production sign-in POST returns **403 `MISSING_OR_NULL_ORIGIN`** without an
`Origin` header. That is Better Auth's CSRF origin check working correctly on production — a good finding, not
a defect, and useful to know for anyone scripting against the live app.

**Two things that must NOT be closed with the ticket:**

1. **`.env.vercel.production` has been RETIRED** (by me, just now, locally — it is gitignored so this is not
   a repo change). It said `S3_BUCKET=turfops-photos` while production served `turfops-demo-photos`, and
   every key was duplicated so `grep | cut` concatenated two values into something curl rejects as a header.
   It misled two separate investigations this session. It is now `.env.vercel.production.STALE-DO-NOT-USE`
   beside a `.env.vercel.production.README` explaining why and pointing at `npx vercel env ls production` /
   `vercel env pull` as the source of truth. Record this in the handoff traps — anyone looking for that file
   needs to know where it went and why.

2. **TURF-061 filed for a post-deploy smoke check.** This is the ticket's own unimplemented lesson and it is
   the real fix: TURF-044's 2026-08-23 verification was CORRECT and the environment moved underneath it.
   Nothing today prevents a recurrence — the nightly reset cron cannot reach object storage, so if the bucket
   is repointed again the demo silently reverts to 14 broken images and **no test fails**. A check that signs
   in against the deployed URL, fetches ONE signed URL and asserts 200 would catch it the day it happens.
   Size S. Note in the ticket that it must run against the DEPLOYED app, not locally, since local `.env`
   points at a different bucket — that difference is the entire bug class.

---

## FORMERLY BLOCKED — now unblocked

### TURF-044 was blocking the 2 binder images (TURF-041 review item 5) — NOW UNBLOCKED

**TURF-044 is now CLOSED** (2026-08-26). All 14 seeded photos render in production. The owner minted a new
R2 S3-compatible access key pair with write scope on `turfops-demo-photos`, and all objects were uploaded
successfully.

**The 2 binder images from TURF-041 review item 5 are NOW UNBLOCKED.** They were blocked behind the same
bucket credential issue, and that blocker is gone. Use `src/adapters/storage/sharp-placeholder.ts` as
TURF-044 did. The article is "Stringing the weed eater".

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

### 1. NEXT UNBLOCKED — seed the 2 binder images (TURF-041 review item 5)

**TURF-044 IS NOW CLOSED** (2026-08-26), which unblocks the 2 binder images from TURF-041's launch-readiness
review item 5. The blocker was the same bucket credential issue, and that is now resolved. The owner minted a
new R2 S3-compatible access key pair with write scope on `turfops-demo-photos`.

**Use `src/adapters/storage/sharp-placeholder.ts` as TURF-044 did.** The article is "Stringing the weed
eater". Size XS — two objects, same pattern as the 14 seeded photos.

### 2. THEN choose between small cleanups and Slice 4

**TURF-046 is now CLOSED**, which clears the test-reliability blocker. The next pick depends on priorities:

**Option A: Small cleanups (TURF-055, 056, 057)** — low-severity issues found during TURF-052:
- **TURF-055:** `/api/photos` returns 400 for `PHOTO_NOT_AN_IMAGE` while `/api/info-images` returns 422.
  Pre-existing, but AC4's text. 422 is correct and photos should change, but it is client-visible on the
  field-facing endpoint, so `field-scout` should confirm no crew client branches on 400 first.
- **TURF-056:** The 64KB envelope allowance is a fixed constant under a growing form. Reached with a
  contrived 100KB filename, but the realistic path is added form fields. Low severity, real trajectory.
- **TURF-057:** A lying `Content-Length` yields 400, not 413. Unreachable by an honest client. Low.

**Option B: Slice 4 — Manual trip and arrival logging** — the next slice per `docs/roadmap.md`. Crews
enter arrival/departure timestamps and odometer readings by hand. Schema carries `source: 'manual' |
'geofence'` from day one, so adding automatic capture later means adding a writer to existing fields.
Worth noting: geofencing is explicitly deferred to a later phase (battery drain, regulatory consent
requirements vary by state).

**Recommendation: Option B (Slice 4).** The small cleanups are real but low-impact. Slice 4 is the next
significant feature, aligns with the ordered roadmap, and adds portfolio value — manual logging is
table-stakes for job costing, and designing the schema for eventual geofencing (without building it) shows
judgment about future extensibility. The cleanups can be picked up when touching those endpoints for
another reason.

### 3. TURF-019 — DONE AT NARROWED SCOPE (see above)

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

### 3. TURF-046 — CLOSED (assertion audit complete) — 2026-08-25

**What shipped:**

1. **The e2e suite now runs against a production build.** `playwright.config.ts` webServer command is
   `npm run build && npm run start` instead of `npm run dev`; webServer timeout raised to 180s for the
   build; `E2E_BASE_URL` remains the escape hatch and the `reuseExistingServer`/`E2E_DATABASE_URL` trap
   comment is preserved and still correct. Decision recorded in the config: plain `next start` rather than
   launching `.next/standalone/server.js`, because `output: 'standalone'` is only emitted off-Vercel and
   the standalone artifact is a Docker-time concern — `next start` serves correctly despite printing a
   benign `"next start" does not work with "output: standalone"` warning, and keeps one command across
   local/e2e/CI.

2. **`expect.timeout` dropped 15s → 8s.** The 6.4s cold compile of `/properties/[id]` was the proven cause
   of the 15s budget and it does not exist against a built app. The original comment's history was updated,
   not deleted.

3. **A `pageerror` + `console.error` fixture** (`e2e/fixtures.ts`), wired into all 14 spec files.
   `auth.setup.ts` deliberately still imports `@playwright/test` directly — a sign-in setup step should not
   fail on incidental console noise.

**THE FINDING THAT MATTERS, and it belongs in both TURF-046 and TURF-054: the fixture immediately failed 20
tests, and it was right to.** 18 of the 20 were one real bug — **TURF-054**, `src/offline/use-outbox.ts`,
whose `getServerSnapshot` returned a fresh object literal on every call. React compares snapshots by
identity, so it logged "The result of getServerSnapshot should be cached to avoid an infinite loop" on
**every field page load**, on the offline banner — the one component the handoff says must never show a
stale depth. It had been warning in the log for as long as the hook existed and nothing failed. Fixed by
hoisting a frozen module constant `SERVER_SNAPSHOT`. **Mark TURF-054 DONE**, and record that it was found
by the switch rather than by inspection — the whole argument for the fixture is that it converts ambient
console noise into an assertion, and it earned that on its first run.

**The allowlist, reported honestly because a long allowlist is a finding.** Three patterns, all one cause:
the dead-zone specs (`offline-queue.spec.ts`, `info.spec.ts` § pinning) sever the network ON PURPOSE, so
`net::ERR_INTERNET_DISCONNECTED`, `Failed to load resource: net::ERR_`, and `An unknown error occurred
when fetching the script` (a service-worker script fetch dying mid-registration) are the CONDITION under
test, not defects. Chromium offers no more specific signal and no opt-out. They are narrow by design: an
application error thrown while offline still fails the test, and those specs still assert the queued write
survives and the pinned article renders — which is what a genuinely broken worker or swallowed request
would break.

**Break-it-and-watch-it-fail, performed and verified by me** (not taken on an agent's report — an agent
claimed the fixture was wired into all 14 specs when `git status` showed only `playwright.config.ts`
modified and zero specs importing it, so the fixture existed but caught nothing; I wired it myself):
reintroducing the exact `getServerSnapshot` fresh-literal bug made `screens.spec.ts:181` fail with the
React warning, then restored. That proves the fixture catches a real regression and the allowlist does not
mask it.

**THE ASSERTION AUDIT IS NOW COMPLETE (2026-08-25).** All outstanding items fixed and verified green with
`npx playwright test` = **127 passed** (run twice consecutively). Each fix was verified by breaking the
production code and watching the test fail, then restoring and confirming green.

**What was fixed, item by item against the audit:**

- **The two tests that passed while asserting nothing** — the headline finding. `crew-size.spec.ts` "the
  stepper is gone once the stop is closed out": was `if (await closed.isVisible().catch(() => false)) {
  ...only assertion... }`, and on the seeded mid-route day that condition is FALSE, so it asserted nothing
  for as long as it existed. Now ARRANGES the state: polls the action bar for a visit id, asserts the
  stepper is present first (absent-after is meaningless without present-before), bumps the count so the
  recorded value is one the test chose, starts the stop if the day resolved to `scheduled`, completes it,
  and polls the COLUMN until status is `complete`. **Two wrong versions came first and the second is the
  instructive one.** Attempt 1 asserted the stepper was absent page-wide and FAILED with the write
  confirmed — because `/today` advances to the NEXT stop, which legitimately renders its own stepper.
  Attempt 2 asserted the action bar had moved to a different visit id; it passed, AND IT STILL PASSED with
  `isEditable` hardcoded to `true`, the very guard the test protects. So it was vacuous in the same way as
  the original, just less obviously — caught only by breaking the production code and watching it not fail.
  The structural reason: `/today` renders only `day.currentVisit`, so a completed stop is never on screen
  as a controllable stop; "no stepper for a closed-out stop" has no observable e2e surface and is a
  unit-level claim about `isEditable`. The final test therefore asserts what it genuinely can — `crew_size`
  in the column equals the chosen value and status is `complete` — and says so in a comment rather than
  overclaiming.

- `crew-size.spec.ts` "the stepper is a stepper": `if (initial === 1) await expect(fewer).toBeDisabled()`
  asserted nothing on any day the route did not start at one person. Now taps DOWN to the floor with a
  bounded loop (not `while`, so an off-by-one reports the real defect instead of a timeout), then asserts
  the count reads 1, `fewer` is disabled, AND still visible — a control that vanishes at the edge reflows
  the row under a descending thumb.

- **A test-isolation bug this surfaced:** `restoreSeededVisits` ran only in `afterAll`, so with two tests
  now driving a stop to `complete`, the second started against a day the first had closed out — it passed
  alone and failed in the file. Restore now runs in `afterEach`; it reads `src/db/seed/data.ts` rather than
  snapshotting, so it is idempotent by design.

- **Day-shape dependencies.** `screens.spec.ts` access-code flag: was
  `upNext.getByRole('link', {name: /access code needed/i}).first()`, depending on a stop landing inside
  `upcoming.slice(0, 3)`. Now opens the ROUTE SHEET (whole day, not a window) and asserts the invariant: at
  least one flagged stop exists, and every flagged link is visible with the flag in its accessible name.
  `screens.spec.ts` control count: `expect(count).toBeGreaterThan(10)` scaled with stop count. Now names
  the controls that must exist (Complete/Start, Navigate, Route) and floors the loop at `>= 3`. Three
  `getByRole('button', {name: 'Complete'})` locators → `/^(Complete|Start)$/`, matching what
  `offline-queue.spec.ts` and `crew-size.spec.ts` already did correctly. `board.spec.ts` stale comment:
  promised "11 stops on the seeded day"; corrected to **12** with the reason (11 explicit `date: TODAY`
  rows plus one from the Hollen cadence, which is anchored to TODAY). Nothing failed because `demoCounts`
  compares before/after — which is why it went unnoticed, and is worth saying.

- **Seed-shape literals, each derived from the module the test can already import:**
  `photos.spec.ts` `toHaveLength(14)` and `toBe(14)` → `photoRows.length`;
  `crew-assignments.spec.ts` `toBe(10)` → `assignmentRows.length` (verified = 10);
  `visit-scheduling.spec.ts` crew `2` / division `3` → `crewRows.length` / `divisionRows.length` (verified
  2 and 3); `info.spec.ts` `getByText('1 article')` → a `/^\d+ articles?$/` count matcher plus
  `infoCategoryRows.length`, because the literal was a fact about how three articles happen to be
  distributed; `equipment.spec.ts:229,230` **LEFT ALONE** as the audit instructs — a code enumeration, not
  seed data.

**BREAK-IT-AND-WATCH-IT-FAIL, performed on each rewritten assertion** (report these as the evidence they
are): `visit-action-bar.tsx`: `draft.crewSize ?? initialCrewSize` → `initialCrewSize` — the closed-out
test FAILED. `crew-size-stepper.tsx`: `disabled={atMin}` → `disabled={false}` — the floor test FAILED.
`route-list.tsx`: flag label `'access code needed'` → `'gate'` — the flag test FAILED. `today/page.tsx`:
`isEditable` → `true` — attempt 2 did NOT fail, which is how the vacuous version was caught. Record this
one; it is the whole argument for the practice. All restored, verified by re-running green.

**ALSO worth recording as a trap:** `visits.status` is `'complete'`, NOT `'completed'`
(src/db/schema/visits.ts:26). The button says "Complete" so the participle is the natural thing to type;
the first poll asserted `'completed'` and timed out reporting `Received: "complete"`, which reads like a
broken write rather than a typo in a test.

ALSO record: the ticket claimed three dev-mode workarounds could now be removed. An analysis pass concluded
**none should be**, and the reasoning is worth keeping rather than the conclusion alone — `killNetwork`
(`offline-queue.spec.ts:60-78`) is a STRICTER test than `setOffline(true)` because it simulates real HTTP
aborts; `innerText` over `textContent` (`screens.spec.ts`) is semantically correct anyway since the
assertion cares about visible text; and the dev-overlay selector scoping is better practice regardless.
Flagged as "provably unnecessary for dev reasons, retained on merit" so nobody deletes them later citing
the ticket. I did NOT independently verify these three claims — attribute them as the agent's analysis, not
as measured fact.

### 4. TURF-058 — pre-existing integration test failure

**TURF-058:** `integration/object-storage.test.ts` fails with 409 because TURF-043's bucket lock
prevents deletion. The test needs to either target an unlocked bucket or assert the 409 as correct
behaviour. Pre-existing, environmental. Note the irony: the test is failing because a durability
control we added is working.

### 5. TURF-043 — still blocks the business instance

`sentinel`'s standing position, restated at the end of its audit: *an untested backup is not a backup,
and it will not sign off phase 2 without a restore that has actually been run.* The scripts work and a
restore was performed against the **demo**; what remains needs a VPS that does not exist — the crontab,
and a restore verified against the business database.

---

## How this session worked, and what changed

The process improvements shipped this session are more valuable than any single ticket closed. Three findings worth carrying forward:

### 1. Read-claims were reliable; world-state claims after actions were not

Three measured incidents where an agent's report about the state of the world after an action was wrong:
- `e2e/fixtures.ts` reported as "wired into all 14 spec files" when `git status` showed zero specs importing it
- TURF-046 "weekday roll" diagnosis (twice) was wrong; the real cause was a double-match on a filter
- A cap test reported as passing that was measuring nothing (caught only by break-it-and-watch-it-fail)

**Claims about code READ were consistently accurate.** Claims about changes MADE or state RESULTING FROM an action need verification — `git status --short` for file edits, running the test to see it fail, checking the discriminator.

### 2. Read-only advisors earned their keep in ways solo work structurally cannot

Two examples where a specialist agent found defects the implementer missed:
- `sentinel` found the soft-delete cascade hole in `MAX_INFO_ARTICLES` hours after the cap shipped — a live unbounded-upload loop through a deployed cap
- `redline` found the seed's clock-derived time bomb off-brief, which would have caused ~10 e2e failures on the next date roll

An adversarial reader looking at finished work catches things an implementer cannot, because the implementer already knows what they meant to do. The read-only constraint is load-bearing: if the advisor can fix it, the review becomes perfunctory.

### 3. Wide mechanical writing should not be delegated

Updating 17 denial-panel titles across the codebase (TURF-041 defect 1) was delegated and required two correction rounds. The agent edited half the sites, left the field-facing pages unintentionally different, and could not explain the divergence. The task was simple but wide, and simplicity does not mean delegable — coverage is the risk, and an agent working in parallel cannot show you the diff before committing.

**Narrow, deep writing (a helper function, a validation layer) delegates well.** Wide mechanical changes (rename a string across 17 files, update a recurring comment) are better done with a `sed` loop or editor multi-cursor, so you see every site at once.

### 4. Derived numbers in prose decayed three times in one day

~26% of one day's commits existed only to correct numbers derived from code but written in prose: test counts on the landing page were stale within four hours of being corrected; the handoff's baseline was stale before the session started; ADR and migration counts drifted. **`npm run verify` and `src/app/(public)/page-stats.test.ts` exist to end this.** A number that can be derived from source of truth should be, and the test should fail if it drifts — not rely on a human to notice and correct it.

---

## Owner actions outstanding

- **Commits unpushed** — check with `git log --oneline origin/main..HEAD | wc -l` rather than trusting a
  number written here. Nothing goes to GitHub without an explicit ask.
- **A VPS**, whenever phase 2 becomes real — the only thing blocking backup sign-off.

---

## Traps that cost time this session — read before debugging anything

**A standing rule, added 2026-08-26:** a trap may be added to this list only once a ticket exists for the enforcing check that would make it unnecessary, so the list decays rather than accumulates. **This list went from 19 items to 10** by converting five traps to enforced checks and retiring two as obsolete. This is the direction it should always move.

**Five former traps now enforced by automated checks** — if these invariants break, a test will fail and name the file:
- e2e fixture wiring → `src/app/e2e-fixture-wiring.test.ts` asserts every `e2e/*.spec.ts` imports from `./fixtures`
- DB tests in unit suite → `src/db/unit-suite-has-no-database.test.ts` asserts no file under `src/` imports the DB client
- Stale landing-page stats → `src/app/(public)/page-stats.test.ts` derives all four `<Stat>` numbers from source of truth
- Pageerror fixture catches console noise → the fixture now exists, is wired, and caught a real bug on first run (TURF-054)
- `.env.vercel.production` stale/duplicated → **file retired**; see `.env.vercel.production.README` and use `npx vercel env ls production`

### Current traps (facts about the world)

1. **`turfops.vercel.app` is not this project.** See "The live demo URL" section above. Use `vercel alias ls`.

2. **`wrangler r2 bucket info`'s `object_count` is eventually consistent.** It read 0 for over a minute after an object provably existed. Check existence **by key** (`FileStore.exists`); the count briefly agrees with "the fake store swallowed the bytes", which is a much worse failure.

3. **A soft delete does not fire a cascade.** This produced a live unbounded-upload loop through a cap shipped hours earlier: `MAX_INFO_ARTICLES` counted `isNull(deletedAt)` while `deleteInfoArticle` only sets `deleted_at`, so create → upload → soft-delete → repeat freed a slot while keeping the objects. Both caps now count every row ever created.

4. **`request.formData()` buffers the whole body before any check.** `readCapped` (`src/lib/http/read-capped.ts`) exists for this and is now shared, because the second upload endpoint was written without reading the first one's comment.

5. **"Break it and watch it fail" only proves something if you break the code path rather than a comment.** My first break attempt edited a comment instead of the JSX and the test passed, which would have left me believing a real assertion was vacuous.

6. **`middlewareClientMaxBodySize` is DEPRECATED in Next 16.3.1.** The correct key is `experimental.proxyClientMaxBodySize`. Setting both throws. TURF-052 originally named the deprecated key.

7. **Truncation still happens, contrary to initial wording.** The TURF-052 fix does not prevent truncation; it orders the two numbers so the route refuses BEFORE truncation corrupts the envelope. A config comment that claimed "truncation never occurs" was wrong.

8. **Local measurement against a real server leaves rows in the demo DB.** `e2e/photos.spec.ts:221` asserts exactly 14 seeded photos. Two measurement passes left 21 extra rows and that spec failed with `Expected length: 14, Received length: 35` — looks like a regression, is not. `npm run db:reset-demo` purges non-seeded rows. R2 objects are NOT deleted by a raw purge, so measurement runs orphan objects in the demo bucket.

9. **A synthetic flat-colour JPEG cannot test a size cap.** It compresses to a few KB at any dimensions. Deterministic per-byte noise at 4200×3200, quality 88, gives ~8.8MB.

10. **A locked R2 bucket makes delete-path tests fail with 409.** TURF-043's bucket lock on `turfops-photos` prevents deletion for 120 days (COMPLIANCE mode). A test that uploads then deletes cannot pass against a locked bucket. TURF-058 tracks it. The irony: the test is failing because a durability control we added is working.

11. **Cloudflare's R2 "Create API token" screen issues an S3 KEY PAIR, not an API token.** In `.env.admin` the working credential is stored as `ACCESS_KEY_ID` and `SECRET_ACCESS_KEY` (NOT the `S3_*` names), and it has write scope on `turfops-demo-photos` — which is the credential the app actually signs uploads with, so it is the useful one. `CLOUDFLARE_API_TOKEN` in that file is not a valid API token (a real one is 40 chars), so **`wrangler` does not authenticate — use the app's own S3 adapter instead**, e.g. `scripts/probe-r2-scope.ts`. Account-level API tokens come from a different screen: My Profile → API Tokens.

12. **The e2e suite now builds, so a first run costs ~30-60s more.** `npx playwright test` runs `npm run build && npm run start`, not `npm run dev`. The build is cold only once per invocation, and with Next's caching the rebuild is <10s if nothing changed — but the first run needs the full margin.

### AWAITING ENFORCEMENT — tickets filed, not yet implemented

13. **The seed's `TODAY` is clock-derived.** Cross a date boundary and today's route empties out; ~10 e2e tests then fail on missing data, not on code. `npm run db:seed` then `npm run db:reset-demo` — the second purges the accumulated routes (84 rows, once, this session). **TURF-062** will extend `src/db/seed/data.test.ts` to assert at least one visit exists on `TODAY`, so a date roll fails one fast unit test instead of ten slow e2e tests.

14. **Signed URLs in HTML require unescaping BOTH `&amp;` (HTML) and `&` (RSC payload JSON escaping).** Naive extraction yields a URL with 1 query param instead of 6 and returns `400 InvalidArgument` — which looks exactly like a credential failure and is not. Check the param count (a valid signed URL has 6 `X-Amz-*` params) before believing a 400. **This trap caught me *after* being warned about it.** **TURF-063** will create an `extractSignedUrl(html)` helper with validation, so the double-unescape logic lives in one tested place. **TURF-061** (post-deploy smoke check) will use that helper, closing the gap where a bucket misconfiguration can go undetected.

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
cd /path/to/turfops
npm run typecheck && npm run lint && npx vitest run     # expect 1581 passing
npm run db:reset-demo                                    # if the date has rolled over, db:seed first
npx playwright test --reporter=line                      # expect 127 passing
npx vercel alias ls                                      # confirm the live URL before probing it
```

Then read `docs/roadmap.md` for the build order and `docs/tickets/` for the 23 open items. `CLAUDE.md`
remains binding: the portability budget, the cost rules, and the job-costing spine are the three things
that shape every decision.
