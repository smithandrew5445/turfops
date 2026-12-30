# Rules and traps

What the code does not tell you: the standing constraints, how work gets checked, and the traps that have cost time.
**For where things stand and what to do next, read `notes/start-here.md`.** The dated status that used to be here
(August 2026) is in git history.

---

## STANDING CONSTRAINTS — read these first, they are not inferable from the code

These were held in the assistant's per-project memory, which does NOT travel with the repository. They
are written here because on 2026-08-31 the owner moved to a different Claude account, and a fresh
assistant would otherwise violate them without any signal that a rule existed.

### 1. TurfOps is independent of any employer, and the repo never names one

It is a personal portfolio piece and the owner's own business tool. No employer account,
credential, billing relationship or work product belongs anywhere in it. The owner has since left
the employer this rule was written about (2026-12). The rule stands for any future one, and the
history was rewritten on 2026-12-21 to remove that employer's name and internal details.

- **No AWS.** Cloudflare R2 for storage (S3-compatible, so the adapter is unchanged), Neon or a VPS
  for Postgres, Vercel or a VPS for hosting. Geocoding (US Census) and weather (NWS/NOAA) are
  keyless, so they need no account at all.
- **Never add an AWS SDK dependency.** `src/adapters/storage/s3.ts` hand-rolls SigV4 with
  `node:crypto` and reads only `S3_*`, so it cannot pick up an ambient AWS identity. An SDK's default
  credential chain would, silently, from whatever `AWS_PROFILE` the shell carries. That is the
  portability budget's rule 5 as much as an ownership one.
- Every vendor signup uses a personal email and a personal payment method.
- **Never commit employer names, internal project names, or details of an employer's systems**,
  including in résumé or personal-site planning, which belongs in its own repository.

### 2. Never publish or push without being asked

The repo is `smithandrew5445/turfops` on GitHub, and it is public. A push to `main` deploys. Pushing, deploying, or creating anything
public is an explicit-request-only action, every time. Prior permission does not carry forward.

### 3. Commits use the GitHub no-reply address, not a personal email

Every commit is authored `Andrew Smith <25306751+smithandrew5445@users.noreply.github.com>`. The
history was rewritten to this on 2026-12-21, and the repo-local `user.email` is set to it. GitHub
attributes no-reply commits to the account, so they count on the contribution graph without
publishing an inbox. **On any other machine, set it before committing:**

```bash
git config user.name "Andrew Smith"
git config user.email "25306751+smithandrew5445@users.noreply.github.com"
```

### 4. Two rules from `CLAUDE.md` that are quietly easy to break

- **Per-worker profitability is office-only, never crew-visible.**
- **No cost-per-machine-hour, ever** (ADR-0014): no stored number may be more precise than its inputs.

### 5. Machine-local state that is NOT in the repository

`.turfops/` (dashboard scratch, session log, resume note) is gitignored deliberately — it once
carried an absolute home path into history. If it is absent, nothing breaks; the dashboard is a
convenience. `.env*` files are likewise absent by design. A restore needs `.env` recreated from
`.env.example` plus the real values, which live in the owner's password manager.

---

## The live demo URL, because this cost real time

**The demo is `turfops-mu.vercel.app`.** `turfops.vercel.app` is **an unrelated app** that happens to own
that name. I spent several turns concluding the deployment was stale and its photos broken — both wrong,
both about someone else's site.

`vercel ls` prints *deployment* URLs, which are protected and 302. `vercel alias ls` shows the name but can list an old
deployment beside it. **`npx vercel inspect https://turfops-mu.vercel.app`** shows what is really being served.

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

## Traps — read before debugging anything

### The four that cost the most (2026-08-31)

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

1. **`turfops.vercel.app` is not this project.** See "The live demo URL" above.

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
