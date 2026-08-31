# Session handoff — 2026-08-31

Where this stands, what to do first next time, and the traps that cost time in this session.

**Read this file, then `docs/roadmap.md`, then whichever ticket you pick up.** Everything below was
verified at the time of writing rather than recalled; where something is a claim rather than a check, it
says so.

---

## STANDING CONSTRAINTS — read these first, they are not inferable from the code

These were held in the assistant's per-project memory, which does NOT travel with the repository. They
are written here because on 2026-08-31 the owner moved to a different Claude account, and a fresh
assistant would otherwise violate them without any signal that a rule existed.

### 1. TurfOps is INDEPENDENT of [former employer], the owner's employer

No shared account, credential, or billing relationship. It is a personal portfolio piece and the
owner's own business tool — not employer work product, and anything deployed into a [former employer]-connected
account muddies ownership.

- **Never deploy to AWS.** Cloudflare R2 for storage (S3-compatible, so the adapter is unchanged),
  Neon or a VPS for Postgres, Vercel or a VPS for hosting. Geocoding (US Census) and weather
  (NWS/NOAA) are keyless, so they need no account at all.
- **Never add an AWS SDK dependency.** `src/adapters/storage/s3.ts` hand-rolls SigV4 with
  `node:crypto` and reads only `S3_*`, so it cannot pick up an ambient AWS identity. An AWS SDK's
  default credential chain **would** — the shell often carries `AWS_PROFILE=[former employer]-prod-developer` —
  and would silently authenticate as [former employer] with no error. This is the single most important reason
  the adapter rule exists.
- Every vendor signup uses a personal email and a personal payment method.

**The accepted coupling — decided 2026-08-22, do not re-raise.** Claude Code itself may run through
[former employer] infrastructure; the owner was shown that exposure and explicitly accepted it. The line drawn
is that the **tooling** may be the employer's, while the **deploy, code, files, and git repo must all
be independent.**

### 2. Never publish or push without being asked

The repo is `git@github.com:smithandrew5445/turfops.git`. Pushing, deploying, or creating anything
public is an explicit-request-only action, every time. Prior permission does not carry forward.

### 3. Git identity may not link commits to the profile

Commits are authored as `Andrew Smith`, and the repo-local `user.email` is
`[owner's personal email]` overriding a machine-global employer address. If that email is not
verified on the GitHub account, pushed commits will not appear on the contribution graph — which
undercuts the point of a portfolio project. Unverified as of 2026-08-31; worth the owner checking
GitHub → Settings → Emails.

### 4. Two rules from `CLAUDE.md` that are quietly easy to break

- **Per-worker profitability is office-only, never crew-visible.**
- **No cost-per-machine-hour, ever** (ADR-0014): no stored number may be more precise than its inputs.

### 5. Machine-local state that is NOT in the repository

`.turfops/` (dashboard scratch, session log, resume note) is gitignored deliberately — it once
carried an absolute home path into history. If it is absent, nothing breaks; the dashboard is a
convenience. `.env*` files are likewise absent by design. A restore needs `.env` recreated from
`.env.example` plus the real values, which live in the owner's password manager.

---

## State

| | |
|---|---|
| Unit tests | **1848 passing** (74 files) |
| Integration tests | **103 passing** (11 files) |
| e2e | **160 passing** — green in both parallel and `--workers=1` runs |
| typecheck / lint / `next build` | clean |
| Working tree | **CLEAN** — everything pushed; local `main` == `origin/main` at `7876a7c`+ |
| Live demo | **https://turfops-mu.vercel.app** — running `7876a7c`, deployed and verified 2026-08-31. TURF-028 (d) confirmed live, including the office write round trip |
| Nightly reset cron | **installed and verified** (`0 9 * * *`, registered and enabled) |
| Migrations | **12 applied** (0000–0011) |
| ADRs | **16 recorded** |
| Open tickets | **74 files** in `docs/tickets/` |

### The live demo URL, because this cost real time

**The demo is `turfops-mu.vercel.app`.** `turfops.vercel.app` is **an unrelated app** that happens to own
that name. I spent several turns concluding the deployment was stale and its photos broken — both wrong,
both about someone else's site.

`vercel ls` prints *deployment* URLs, which are protected and 302. The project's alias is only visible
from **`vercel alias ls`**. Start there.

---

## What shipped since the last handoff — 2026-08-27 to 08-31

1. **Slice 6 increment 1 — the job-costing analysis screen** (`/costing`). Three separate aggregates
   (own / given / received) because joining assists before grouping double-counts hours. Revenue per
   worker-hour is suppressed below a 5-visit sample rather than shown as a precise-looking lie.
2. **TURF-068 — manual route sequencing** (ADR-0009's `display_sequence`). Per-row up/down buttons on
   `/board`, native form submit so it degrades without JavaScript, the WHOLE order submitted for
   idempotency under double-tap. Migration 0010. Verified live: the reorder persists across reload and
   reaches the crew screen.
3. **TURF-036's last criterion discharged** — the person-shaped boundary. `person-shaped.test.ts` scans
   the schema for 18 column fragments (`ssn`, `home_address`, `pay_rate`, `driver_license`…) against an
   allow-list. No person record is reachable on the public demo, gated by SEED and never by a flag.
4. **TURF-028's materials capture** — preset product plus free-text quantity, stored as
   `"Bulk salt · ~350 lb"`: greppable at the front, honest at the back. Gate is snow OR treatment after
   `green-thumb` corrected the DOMAIN, not just the demo (late August is peak curative grub-control in
   central Indiana, and treatment materials are ~35% of that invoice, same as salt on a push).
5. **TURF-028 (d) — the no-salt exception**, which CLOSES TURF-028. Field reveal (unenforced) plus an
   office worklist on `/board` where "requires an explicit reason" is actually enforced. Migration 0011.
6. **TURF-070 and TURF-071 filed** — a real materials blind spot, and unrevoked R2 tokens.

**All verified green**: `npm run verify` = **1848 / 74 files**, `npm run test:db` = **103 / 11 files**,
`npx playwright test` = **160 passed** (parallel and `--workers=1`), `npm run build` clean.

---

## What to pick up next, in order

### 0. DONE — `7876a7c` deployed and verified live 2026-08-31

TURF-028 (d) runs in production. All 7 no-salt specs pass against
`https://turfops-mu.vercel.app`, including the office write round trip — the collapsed
"Record what they said" form saves the reason and moves the row out of the unexplained group. The
landing page serves 1848 / 12 migrations, confirming the deployed code is current.

**Two findings from running the suite against production, which is worth doing after every deploy:**

- **TURF-073 (new)** — an oversized upload returns 413 with **no error body** on Vercel, while it
  carries `PHOTO_TOO_LARGE` locally. The platform proxy aborts before the handler can reply. The
  safety property holds (refused, nothing stored); the crew-facing MESSAGE is what is lost.
- **`route-order.spec.ts:247` fails against production in parallel, passes serially and passes
  locally.** Not a defect in the deploy. `withSeededDayLock` guards the DATABASE, but against a live
  deployment the APP SERVER is shared too, so Next can serve a cached `/board` render populated by
  whichever spec loaded it last while the rows underneath are correct. Use `--workers=1` when pointing
  the suite at production.

### 1. TURF-043 — backup veto on phase 2

The highest-consequence open item: it is the one that can lose real data. `sentinel` owns it.

### 2. TURF-053 / 066 / 067 — dead controls and lying copy

Cheap, and they are what a hiring manager clicks. Same family as TURF-041's nine dead links.

### 3. TURF-014 / 016 / 017 — the snow work

Largest remaining domain area, and September is the right time to start it. Snow is structurally
different from mowing (event-driven, overnight, compressed window, four contract types, materials and
liability documentation) — see `CLAUDE.md` and `docs/domain-rules.md` § 6.

### 4. TURF-069 — crew membership, UNBLOCKED 2026-08-31 and re-scoped

The owner answered: he knows who takes which truck, they rarely switch, and he wants the OPTION to note
it. `green-thumb` and `scope-warden` reviewed the re-scope and DISAGREED — one endorsed a standing
table, the other argued it is wrong for snow. Both were put to the owner, who chose to build **both
halves**: a standing crew-membership table (right for mowing, ~5–10 rows a year, mirrors
`crew_equipment_assignments`) plus an optional per-visit note (right for snow, where composition differs
every night and the driver is often a subcontractor with no row to point at).

**Read the ticket before starting — three rulings and seven traps.** The load-bearing ones: staleness
must be VISIBLE (a stale standing record fails invisibly, unlike a stale gate code); Half B must NEVER
default from Half A, or a stale roster launders itself into a liability record; and `PURGE_ALL` must
exist in `seeded-ids.ts` first, because gating by flag is forbidden and gating by seed needs it.

A middle option — Half B alone, size S — was offered and not taken. It remains the known-good fallback
if Half A decays as predicted.

### 5. TURF-061, TURF-063 — smaller, still open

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

### NEW 2026-08-31 — the four that cost the most

1. **A STALE SEED LOOKS EXACTLY LIKE A CODE REGRESSION.** `crew-size.spec.ts` failed in a full run and
   passed alone. The cause was the calendar rolling from Aug 29 to Aug 31 while the seeded "today" stayed
   Aug 29, so the crew specs ran against an empty route. `npm run db:seed` fixed it with no code change.
   **Re-seed before diagnosing any crew-facing e2e failure.** Ticket for the enforcing check: TURF-072
   (a spec that asserts the seeded day IS today and fails by name).
2. **A REVIEW THAT ONLY READS THE FEATURE MISSES THE MISSING WRITER.** `redline` found that
   `completeVisit` was the sole writer of `no_salt_exception_reason` and `complete` is terminal — so the
   office panel asked a question the app could not answer, and every flagged row would have been
   permanently unclearable. Everything was individually correct; the GAP was between the surface that
   asks and the actor who can answer. Ask "who can write this, and can they reach the screen that asks?"
3. **MY OWN TESTS WERE THE WEAK POINT AGAIN, four of them.** An integration test that restated the
   constant it was testing (so widening the shipped list left it green); function ARITY standing in for
   behaviour; a constant asserted against itself while its comment claimed to prove schema agreement; a
   wording rule scanning preset labels ("Bulk salt") instead of the prompt copy where the risk lives.
   **Delete the line under test and confirm the test goes red.** Both new e2e tests were verified that
   way and both genuinely failed.
4. **A FILE NAMED `STALE-DO-NOT-USE` HELD LIVE CREDENTIALS.** Its own header said the values were
   current and verified; its R2 keys returned HTTP 200. A name is not a state. See TURF-071.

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
npm install
npm run db:seed                                          # DO THIS FIRST — see the note below
npm run verify                                           # expect 1848 passing (74 files)
npm run test:db                                          # expect 103 passing (11 files)
npx playwright test --reporter=line                      # expect 160 passing
npx vercel alias ls                                      # confirm the live URL before probing it
```

**RE-SEED BEFORE BELIEVING ANY E2E FAILURE.** The seed derives "today" at seed time, so once the
calendar rolls past it, today's route is EMPTY and every crew-facing spec fails against nothing. That
happened on 2026-08-31: `crew-size.spec.ts` failed, looked like a real regression in the work in
flight, and was cured by `npm run db:seed` with no code change. It is the single cheapest wrong
diagnosis to avoid on this project.

Then read `docs/roadmap.md` for the build order and `docs/tickets/` for the 74 ticket files. `CLAUDE.md`
remains binding: the portability budget, the cost rules, and the job-costing spine are the three things
that shape every decision — and the standing constraints at the top of THIS file are binding too, since
they do not appear anywhere in the code.
