# Session handoff — 2026-08-26

Where this stands, what to do first next time, and the traps that cost time in this session.

**Read this file, then `docs/roadmap.md`, then whichever ticket you pick up.** Everything below was
verified at the time of writing rather than recalled; where something is a claim rather than a check, it
says so.

---

## State

| | |
|---|---|
| Unit tests | **1655 passing** (64 files) |
| Integration tests | **82 passing** (7 files) — fully green, including the `object-storage.test.ts` bucket-lock failure that had been red all session |
| e2e | **130 passing** — green three consecutive runs; suite runs against a production build |
| typecheck / lint / `next build` | clean |
| Working tree | **CLEAN** — everything pushed; local `main` == `origin/main` at `bc1599e` |
| Live demo | **https://turfops-mu.vercel.app** — running current code |
| Nightly reset cron | **installed and verified** (`0 9 * * *`, registered and enabled) |
| Migrations | **10 applied** (0000–0009) |
| ADRs | **16 recorded** |
| Open tickets | **64 files** in `docs/tickets/` |

### The live demo URL, because this cost real time

**The demo is `turfops-mu.vercel.app`.** `turfops.vercel.app` is **an unrelated app** that happens to own
that name. I spent several turns concluding the deployment was stale and its photos broken — both wrong,
both about someone else's site.

`vercel ls` prints *deployment* URLs, which are protected and 302. The project's alias is only visible
from **`vercel alias ls`**. Start there.

---

## What shipped this session — 2026-08-26

Everything listed below is committed and pushed to `origin/main`. Working tree is clean at `bc1599e`.

1. **TURF-041** (launch-readiness defects) — `requireRole('office')` in the office layout, nine dead links deleted, five stale landing-page facts corrected, TURF-059 regression surfaced and fixed
2. **TURF-052** (12MB upload cap was unreachable) — `experimental.proxyClientMaxBodySize` set, both endpoints' pre-checks fixed, 17 new tests
3. **TURF-019** (rate limiting, narrowed scope) — generic `consume()` primitive, both upload routes throttled (20/60s photos, 10/60s binder), `rate_limits` pruned in cron
4. **TURF-046** (e2e on production build + assertion audit) — suite moved to `next build && next start`, `expect.timeout` 15s → 8s, `pageerror`/`console.error` fixture in all specs, two tests that passed while asserting nothing fixed, day-shape dependencies removed, seed-shape literals derived
5. **TURF-054** (outbox snapshot fresh on every call) — found by the new fixture on its first real run, fixed by hoisting a frozen module constant
6. **TURF-044** (seeded photos now render in production) — 14-photo write-scoped R2 key pair unblocked it; verified live 200 `image/jpeg`
7. **Two binder images seeded** (TURF-041 review item 5) — and a real bug found: `next/image` optimizer fetched our route without the viewer's cookie, got 307, returned 400; fixed with `unoptimized`
8. **Process retro turned five traps into enforced checks** — `npm run verify`, `page-stats.test.ts`, `e2e-fixture-wiring.test.ts`, `unit-suite-has-no-database.test.ts`
9. **TURF-059** (crew-facing arrival/departure timestamp correction) — shipped end to end
10. **TURF-060 schema half**, TURF-055, TURF-062 — see below

**All verified green**: typecheck clean, lint clean, `npm run verify` = **1655 passed / 64 files**, `npm run test:db` = **82 passed / 7 files**, `npx playwright test` = **130 passed** (three consecutive runs), `npm run build` clean.

---

## What to pick up next, in order

**This is the most important section to read — what to continue, with enough context to start.**

### 1. TURF-060's remaining half — per-vehicle daily odometer log

**The schema, migration and integration tests are DONE and green.** Migration 0009 landed, `equipment_daily_logs` exists (NOT `vehicle_daily_logs` — the owner decided this because the ticket's own notes warned the narrow name "would force a rename migration or an inaccurate name", and `equipment.ts:82-84` already commits that TURF-030's hour-meter readings are "the same shape as Slice 4 odometer readings"). The composite FK to `equipment(id, category)` is proven working, the unique index makes writes idempotent, and the check constraints reject what they should.

**UPDATE THE TURF-060 TICKET ITSELF** so its acceptance criteria and migration filename match reality — it still says `vehicle_daily_logs` in prose and ACs.

**What remains is everything above the database:**

1. A Server Action to write a reading (`recordEquipmentLog` or similar), wired to the outbox
2. The crew-facing UI — a **persistent banner at the bottom of `/today` shown after ANY stop is closed**, never gating anything. The ticket's § UI section is the spec: quick-pick time deltas (not a datetime input), pre-expanded when arrival is absent, never mandatory
3. A 4th queueable outbox action (beside `startVisit` / `completeVisit` / `skipVisit`), plus an `entryForTrip(crew, date)` lookup beside the per-visit one — because the outbox is keyed by `visitId` today and an odometer row is keyed by `(equipment_id, log_date)`
4. Prefill from the previous reading for that truck — so it is usually a small edit rather than six fresh digits
5. Office gap report: "Trucks with no reading on [date]" lists equipment and flags `start < yesterday.end`

Read TURF-060 — it is detailed. The § UI and § Offline sections are the spec for what's left.

**NAMING DECISION TO RECORD:** The table is `equipment_daily_logs`, NOT `vehicle_daily_logs` as the ticket says. The owner decided this because the ticket's own notes warned that the narrow name "would force a rename migration or an inaccurate name", and `equipment.ts:82-84` already commits that TURF-030's hour-meter readings are "the same shape as Slice 4 odometer readings".

### 2. TURF-061 — post-deploy smoke check for seeded photos

Small ticket, but it is the enforced version of a bug class that has bitten twice: a verification that was CORRECT while the environment moved underneath it. A check that signs in against the deployed URL, fetches ONE signed URL and asserts 200 would catch a bucket misconfiguration the day it happens. Size S.

Depends on TURF-063 (the `extractSignedUrl` helper), or can inline the double-unescape logic and extract it after.

### 3. TURF-063 — signed-URL extraction helper

The double-unescape logic (`&amp;` then `&`) has caught people after being warned about it, and it recurred in the handoff itself. A helper with validation (asserts 6 `X-Amz-*` params) turns a recurring trap into a function. Size S, and TURF-061 will use it.

### 4. Slice 5 or 6, or the remaining small tickets (TURF-056, 057, 058)

Per `docs/roadmap.md`. TURF-055 and TURF-062 are done. TURF-056 (64KB envelope allowance), TURF-057 (lying Content-Length), and TURF-058 (object-storage test on locked bucket) remain.

---

## Process findings — worth more than any single ticket

These are the lessons earned from evidence this session. They shape how the next session should work.

### 1. Claims about code READ have been reliable; claims about world-state AFTER AN ACTION have not

Measured today: an agent reported wiring a fixture into 14 files when the tree showed one modified file and zero importers; another reported "typecheck clean, lint clean, tests pass" while the suite was 33 failing; another reported "127 passed against a production build" when the run had reused a stray dev server on a different database. Two reached a commit message before being caught.

**Hence `npm run verify`: one command, one artifact, and its raw tail is the only admissible evidence.** Do not quote a subagent's counts into a commit or a doc.

### 2. Prefer a discriminator to a result

"127 passed" was TRUE and still wrong — it passed against the wrong server. The thing that caught it was an artifact containing "Open Next.js Dev Tools". Ask what would distinguish a real pass from a plausible one, and report that.

### 3. `.claude/agents/foreman.md` now encodes the rules earned from evidence

- Parallel only when at most one agent can write (`scribe` is a writer; `bedrock`+`conduit` in parallel is two writers)
- `scope-warden` required for INTENT-driven work (new features) and exempt for SYMPTOM-driven (bugs, stale facts)
- Break-it-and-watch-it-fail narrowed to three test signatures rather than a blanket tax: (1) an `await` inside an `if` that guards the only assertion, (2) assertions about presence/absence of UI elements rather than values, (3) assertions whose subject is a POSITION in a list

### 4. Twice today a feature I called verified was not, both the same shape

I tested a LAYER instead of the path the user takes. The binder images (tested the route, not the `/_next/image` path the browser uses) and TURF-059 (the unit suite passed 103/103 with the override wiring deleted, because contract tests build the payload themselves rather than observing what the component sends).

**Test the path, not a layer.**

---

## Owner actions outstanding

**The TurfOps GitHub repo is still PRIVATE.** It must go public for the personal website's links to work — the site's central claim is "work you can verify", and every "read the code" link 404s until then. The repo IS clean: employer strings and `.turfops/` were stripped from all 101 commits with `filter-repo`, verified zero hits in content and commit messages, and no credential was ever committed.

**The landing page's "not built" list is STALE** — it still says no arrival/departure logging, which TURF-059 shipped today. Fix before publicising. Note `page-stats.test.ts` cannot catch prose claims, only the four numbers.

**No CI.** `.github/workflows/` is empty. `npm run verify` exists and a workflow running it on push is ~15 lines. For a project whose selling point is rigor, this is the cheapest credibility gap to close.

**A VPS**, whenever phase 2 becomes real — still the only thing blocking backup sign-off.

---

## Traps that cost time this session — read before debugging anything

**A standing rule, added 2026-08-26:** a trap may be added to this list only once a ticket exists for the enforcing check that would make it unnecessary, so the list decays rather than accumulates. **This list went 19 → 14 today** by converting five traps to enforced checks and retiring two as obsolete. This is the direction it should always move.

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

13. **The e2e suite streams behind Suspense:** `getByRole('listitem')` sees only the nav until React reveals the boundary, because a hidden buffer is absent from the accessibility tree — and `.count()` does not retry. Use a CSS locator plus a retrying assertion. Latent for two days, reachable only once the suite moved to a production build.

14. **Counting anything in a Next response by hand: strip `<script>` first.** 14 triggers for 7 rows was the RSC flight payload, not duplicate DOM.

15. **`usesSeededDay(test)` in `e2e/seeded-day-lock.ts`** — the rule is NOT "writers take the lock", it is "anything whose assertions depend on the seeded day's SHAPE takes the lock". Readers were the majority and the last to be noticed.

16. **Drizzle can emit a `unique` constraint AFTER the composite FK that references it**, and an FK across differing column types (`text` vs an enum) fails with "cannot be implemented" — which broke ALL SIX integration files and read like a harness problem.

### AWAITING ENFORCEMENT — tickets filed, not yet implemented

17. ~~**The seed's `TODAY` is clock-derived.**~~ **RETIRED 2026-08-27 — now an enforced check, twice
over.** The trap had two halves and both are closed. TURF-062 asserts `TODAY` carries a visit in
`visitRows`, so a cadence drift fails one fast unit test. TURF-064 makes the seed SELF-CLEANING: it
recomputes the ids a past anchor would have produced and removes them, so `db:seed` no longer needs a
`db:reset-demo` chaser. `integration/stale-anchor-purge.test.ts` seeds twice across a simulated
boundary and asserts the count — with the fix neutered it reports 93 visits against 71, the exact
figure measured in production.

18. **Signed URLs in HTML require unescaping BOTH `&amp;` (HTML) and `&` (RSC payload JSON escaping).** Naive extraction yields a URL with 1 query param instead of 6 and returns `400 InvalidArgument` — which looks exactly like a credential failure and is not. Check the param count (a valid signed URL has 6 `X-Amz-*` params) before believing a 400. **This trap caught me *after* being warned about it.** **TURF-063** will create an `extractSignedUrl(html)` helper with validation, so the double-unescape logic lives in one tested place. **TURF-061** (post-deploy smoke check) will use that helper, closing the gap where a bucket misconfiguration can go undetected.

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
npm run verify                                           # expect 1655 passing (64 files)
npm run test:db                                          # expect 82 passing (7 files)
npm run db:reset-demo                                    # if the date has rolled over, db:seed first
npx playwright test --reporter=line                      # expect 130 passing
npx vercel alias ls                                      # confirm the live URL before probing it
```

Then read `docs/roadmap.md` for the build order and `docs/tickets/` for the 64 ticket files. `CLAUDE.md`
remains binding: the portability budget, the cost rules, and the job-costing spine are the three things
that shape every decision.
