# Session handoff — 2026-08-25

Where this stands, what to do first next time, and the traps that cost time in this session.

**Read this file, then `docs/roadmap.md`, then whichever ticket you pick up.** Everything below was
verified at the time of writing rather than recalled; where something is a claim rather than a check, it
says so.

---

## State

| | |
|---|---|
| Unit tests | **1554 passing** (53 files) |
| e2e | **123 passing** — green twice consecutively, which was not true at the start of this session |
| typecheck / lint / `next build` | clean |
| Commits unpushed | **~22** — verify with `git log --oneline origin/main..HEAD \| wc -l`; nothing pushed, by standing instruction |
| Live demo | **https://turfops-mu.vercel.app** — running current code |
| Nightly reset cron | **installed and verified** (`0 9 * * *`, registered and enabled) |
| Open tickets | 21 (see § What to pick up) |

### The live demo URL, because this cost real time

**The demo is `turfops-mu.vercel.app`.** `turfops.vercel.app` is **an unrelated app** that happens to own
that name. I spent several turns concluding the deployment was stale and its photos broken — both wrong,
both about someone else's site.

`vercel ls` prints *deployment* URLs, which are protected and 302. The project's alias is only visible
from **`vercel alias ls`**. Start there.

---

## What shipped this session

- **TURF-047** — the offline badge reads CacheStorage instead of the `is_offline_pinned` column, so it
  no longer promises more than the device holds.
- **TURF-049 (option B)** — binder images end to end: transcode profiles, `buildInfoImageKey`,
  `width`/`height` columns, the shared byte pipeline, upload/remove actions, office authoring UI,
  same-origin serving, rendering on both readers.
- **TURF-048** — article images are served from our own origin (`/today/info/img/<id>`), never a
  presigned URL, because `public/sw.js` returns before any caching policy for a cross-origin URL.
- **TURF-046 (the urgent half)** — `e2e/restore-visits.ts` was **corrupting the demo database**. It
  snapshotted in `beforeAll` from two spec files in different parallel workers, so one worker captured
  the other's in-flight mutation as "the original" and wrote it back. It had destroyed the seeded
  `in_progress` visit. Now restores from `src/db/seed/data.ts` — idempotent and worker-independent.
- **TURF-051** — storage caps: `MAX_INFO_ARTICLES = 200`, `MAX_PHOTOS_PER_VISIT = 20`,
  `MAX_VISITS = 20_000`, plus a separate demo R2 bucket with no lock rule and a 30-day lifecycle.
- **TURF-036** — the nightly demo reset cron.
- **TURF-043** — the R2 bucket lock, enabled and CLI-verified.

---

## What to pick up next, in order

### 1. START HERE — the demo is not linkable yet. Four defects, roughly an afternoon.

**Do these in this order**, because #5 depends on #3:

| # | Fix | Where |
|---|---|---|
| 1 | `requireRole('office')` in the office layout, redirect crew to `ROLE_HOME.crew` | `src/app/(office)/layout.tsx:12` |
| 2 | Delete 4 dead nav items + 3 dead content links; add a styled `not-found.tsx` | `src/app/(office)/layout.tsx:42-54` |
| 3 | Re-upload the 14 seeded photo objects to `turfops-demo-photos`; reopen TURF-044 | `npm run db:seed` against prod env |
| 4 | Correct 5 stale facts (`747` tests, 13 ADRs, 1 migration, "not built" list) | `src/app/(public)/page.tsx:197` and nearby |
| 5 | Seed 2 placeholder binder images — **after #3** | `src/db/seed/info.ts` |


A `scope-warden` + `palette` review walked all 22 routes as both roles. The office half is genuinely
strong; the problem is that a visitor's most likely clicks fail.

**The full review is written into
[`docs/tickets/TURF-041-deploy-the-public-demo.md`](tickets/TURF-041-deploy-the-public-demo.md)
§ Launch-readiness review** — findings, file paths, line numbers, the verbatim 404 bodies, and the list of
what is already good and must not be touched. Read that before starting; the summary below is only an
index to it.

1. **The crew role sees office chrome and 15 false "You're signed out" walls.** `routeAccessFor` returns
   `'redirect'` and *nothing consumes it* — `src/proxy.ts` only checks cookie presence, and the
   `requireRole()` calls its comment points to are TODOs in `(office)/layout.tsx:12` and
   `(field)/layout.tsx:11`. A crew at `/board` gets the full office nav and a page saying they are
   signed out, while signed in. **No data leaks** (verified: zero addresses or names in the crew
   payload) — this is a credibility defect, not a security one. `/info` is worse: crew gets the real
   office binder because it checks a permission crew happens to hold.
   **Fix: `requireRole('office')` in `(office)/layout.tsx`, redirect crew to `ROLE_HOME.crew`.** Biggest
   credibility win per line changed, and it is the same defect class as TURF-018.
2. **Nine dead links, four in the permanent nav.** `/schedule`, `/quotes`, `/invoices`, `/settings` all
   404 on every office screen — a 44% failure rate on the most-clicked chrome. Plus
   `/agreements/new` ("Set up recurring service"), `/properties/{id}/quotes/new` ("New quote"), and
   `/visits/{id}`, all sitting in primary action rows beside buttons that work. There is also **no
   styled `not-found.tsx`**, so the most-reached screen is Next's raw default.
   **Fix: delete them.** Nothing is built behind them; five working nav items reads as focused, nine
   with four 404s reads as abandoned.
3. **Every seeded photo 404s on the live demo** — `NoSuchKey`, so signatures are valid and the objects
   are simply absent. TURF-044 is marked done and that is **false in production**. Likely cause: the
   bucket was repointed to `turfops-demo-photos` (TURF-051) which was never seeded with objects. Note
   the seed reports "14 already present" *locally*, against the old bucket. **Reopen TURF-044.**
4. **The landing page undersells the build with five stale facts** — claims 747 tests (actually 1554),
   13 ADRs (16), 1 migration (9), and lists "no customer list, no property create/edit, no photo upload
   pipeline" as *not built* when all three work. A hiring manager reads that and does not click. Also
   "Read next: docs/case-study.md" is styled like a link and is not one.

**Then, cheap and high-value:** seed two placeholder binder images on "Stringing the weed eater" —
TURF-049 shipped image authoring and the seed writes none, so the most visually legible feature in
Slice 3 is invisible. Do it **after** #3 or they will 404 the same way. Use `sharp-placeholder.ts` as
TURF-044 did.

### 2. TURF-052 — the 12MB upload cap is unreachable

Filed this session. Next truncates request bodies at **10MB in middleware**, before the route runs, so
the documented 12MB cap can never be reached and an 11MB phone photo fails with a 400 parse error rather
than succeeding. Affects both upload endpoints. Small fix, real user impact.

### 3. TURF-019 — rate limiting, but only the 80% that matters

A `sentinel` audit found the honest scope. **Reusable:** `src/auth/rate-limit-storage.ts` is 90% generic
— one atomic `INSERT … ON CONFLICT … RETURNING` against `rate_limits`, and only the object *shape* is
Better-Auth-specific. Extract a `consume(key, {window, max})` primitive and put it on the two upload
routes. **Two genuine gaps:** a rolling window cannot bound a monthly bill (needs a separate
service+UTC-date counter), and **nothing prunes `rate_limits`** — add it to the existing cron beside
`pruneExpiredSessions`.

**Explicitly not worth doing at this scale**, per that audit: throttling the geocoder (it has **no
caller at all** — verified, `createProperty` and `updateProperty` geocode zero times), the per-service
daily cap (there are no paid API calls yet: no weather adapter, no email sender), and per-endpoint limits
on all 30+ server actions (Neon-only).

One correction from that audit worth keeping: I worried the new `/today/info/img/<id>` route created an
**R2** cost problem. It does not — R2 Class B is ~$0.36/million. The real meters are **Neon compute and
Vercel invocations**, because `private` cache-control means the CDN can never absorb a read and each hit
runs a 2-table join. The cheap win is caching the metadata lookup in-process by image id; the row is
immutable, which is the same fact the `immutable` header already rests on.

### 4. TURF-046 — the audit is DONE; what remains is applying it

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
- **The decision is: move e2e to `next build && next start`.** No spec asserts dev-only behaviour — there
  is no `pageerror` or `console` handler in `e2e/` at all — and dev mode currently costs the suite three
  documented workarounds. Add a `pageerror` fixture alongside the switch, then drop `expect.timeout` from
  15s back to ~7-8s.

**Already fixed from that report, so do not redo it:** a dated time bomb in the seed. `hollenMakeupId`
hardcoded `2026-06-22` while the rain-out it makes up for drifts with `TODAY` — from **2026-09-01** the
makeup would have *preceded* the skip, rendering "skipped Jun 23, rescheduled to Jun 22" on the live demo.
Now derived (`addDays(HOLLEN_RAIN_DATE, 4)`), with `src/db/seed/data.test.ts` asserting the invariant.

### 5. TURF-043 — still blocks the business instance

`sentinel`'s standing position, restated at the end of its audit: *an untested backup is not a backup,
and it will not sign off phase 2 without a restore that has actually been run.* The scripts work and a
restore was performed against the **demo**; what remains needs a VPS that does not exist — the crontab,
and a restore verified against the business database.

---

## Owner actions outstanding

- **Roll the Cloudflare management token.** Its value appeared in a working transcript on the day it was
  created (`.env.admin`).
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

### The pattern behind most of them

Three separate times this session, an **artifact** beat a hypothesis that sounded right:

- moving e2e failures looked like a data race; the Suspense skeleton was in the trace all along
- a 20MB upload returning 400 looked like my check ordering; the dev log said "truncated at 10MB"
- R2 versioning "obviously" existed; the docs had no such page

When something does not add up, read the log, the trace, or the vendor's documentation before
re-reasoning. And when a fix lands, **break it and watch the test fail** — that practice caught a badge
test that passed with the feature disabled, and a cap test that was measuring nothing.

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
npm run typecheck && npm run lint && npx vitest run     # expect 1554 passing
npm run db:reset-demo                                    # if the date has rolled over, db:seed first
npx playwright test --reporter=line                      # expect 123 passing
npx vercel alias ls                                      # confirm the live URL before probing it
```

Then read `docs/roadmap.md` for the build order and `docs/tickets/` for the 21 open items. `CLAUDE.md`
remains binding: the portability budget, the cost rules, and the job-costing spine are the three things
that shape every decision.
