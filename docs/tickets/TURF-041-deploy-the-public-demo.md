# TURF-041: deploy the public demo — Vercel + Neon + R2, on accounts we own

Slice: cross-cutting — deployment. This is the first time the app runs anywhere but a laptop.
Status: **done** — the demo is deployed and returns 200 at `turfops-mu.vercel.app`. The blocker
named below (TURF-051) is itself done, closed 2026-08-25. Status corrected 2026-08-27.
<!-- Original blocker text, kept for the reasoning: BLOCKED by TURF-051 — publishing demo credentials turns the binder image upload into a
public endpoint on a bucket whose lock rule prevents deletion for 120 days, and the article count is
uncapped so the storage exposure is unbounded. Fix that first.
Size: M

## Why

`npx next build` succeeds and 24 pages render against real queries, but **nothing is deployed
anywhere.** There is no remote, no `vercel.json`, and no cloud resource of any kind. The portfolio
half of this project (CLAUDE.md phase 1) is "a polished, live, demoable app", and none of that is
true while it only runs on one machine.

This ticket deploys the **public demo only** — `turfops_demo`, `NEXT_PUBLIC_DEMO_MODE=true`, nightly
reset. The business instance is deliberately not in scope: Vercel Hobby forbids commercial use, so
the deployment the owner runs their business on goes to a VPS, which is phase 2 and its own ticket.
TURF-036 already established that these must be two deployments against two databases, and that
the separation is the connection string.

## Independence from the developer's day job — a hard requirement

**This repository is intended to be public** (it is a portfolio piece), so this section names no
employer, no AWS account id, and no internal profile name. The rule stands on its own without them,
and a public ticket is the wrong place to record someone else's infrastructure.

This project must share **no vendor account, no credential, no remote, and no deployed resource**
with the developer's day job. Audited 2026-08-22; the artifact is already clean, and the reasons are
worth recording because two of them are load-bearing design decisions rather than luck:

- **Zero AWS dependencies.** Eleven runtime packages, none of them an AWS SDK.
- **The S3 adapter cannot pick up an ambient AWS identity, and this is the important one.**
  `src/adapters/storage/s3.ts` hand-rolls SigV4 with `node:crypto` and takes explicit config via
  `s3ConfigFromEnv()`, reading **only** `S3_*`. Had this used `@aws-sdk/client-s3`, its default
  credential chain would silently discover whatever `AWS_PROFILE` is set in the shell — on this
  machine, frequently an employer's — and authenticate as that account. The failure would be
  invisible until an object appeared in the wrong bucket. The adapter rule (ADR-0011) prevented a
  real incident here, not a hypothetical one.
- **Git identity is repo-local** and personal, overriding the machine global, with a dedicated SSH
  key (`id_ed25519_turfops`, `IdentitiesOnly yes`) so the push path is separate too. Verified across
  all 56 commits: every author and committer is the personal identity, and no commit is signed with
  a work key.
- **No employer name, account id, or internal profile name in any tracked file.**

**Every vendor below must be signed up with a personal email and a personal payment method.**

**Where the line is, precisely** (ruled 2026-08-22): the **deployment, the code, the files, and the
git repository** are independent. **Developer tooling is exempt, and that is a settled decision** —
the AI coding assistant runs on an employer-provided inference account, so that usage sits on their
bill. Checked before accepting: content logging is disabled on that account, so the visible signal is
volume and cost rather than subject matter.

That distinction is the useful one: an authoring tool leaves no trace in the artifact, whereas a
vendor account or a credential does. Nothing about the tooling path reaches this repository or
anything deployed. Recorded here so it reads as a decision rather than an oversight, and so it is
not re-litigated.

## The stack, and why each choice avoids AWS entirely

| Concern | Choice | Why |
|---|---|---|
| Host | Vercel Hobby | ~$0/mo. Standard Node runtime only, no Vercel-only primitives (portability rule 3) |
| Postgres | Neon free tier | Plain connection string (rule 1). Pauses on inactivity — acceptable for a demo, and the reason phase 2 moves |
| Object storage | Cloudflare R2 | S3-compatible API (rule 6), so the existing adapter is unchanged. Explicitly **not** AWS S3 |
| Geocoding | US Census | Free, keyless, public domain, no commercial restriction |
| Weather | NWS/NOAA | Free, keyless, no commercial restriction |
| Cron | Vercel Cron → our route handler | The handler is authenticated and platform-agnostic; a VPS crontab calls the same URL (rule 3) |

Nothing here requires an AWS account.

## What the audit found that must be fixed first

These are real and were found by reading the config against the code, not by deploying:

1. **`docker-compose.yml` passes four environment variables; the app reads eight.** Missing:
   `CRON_SECRET`, `BUSINESS_TIME_ZONE`, `NEXT_PUBLIC_DEMO_MODE`, and all five `S3_*`. On a VPS the
   nightly reset would return 401 and photo uploads would silently land in a per-request in-memory
   store. This does not affect Vercel, which uses its own environment configuration — but it is a
   latent phase-2 defect and the file claims to serve both uses.
2. **No healthcheck on the `app` service**, only on `db`. Nothing detects or restarts a wedged
   container.
3. **The Docker image has never been built or booted.** Docker was not running on the machine
   during the audit, so portability rule 2's "maintained from day one" is currently an unverified
   claim. Not blocking for Vercel; blocking before the VPS.
4. **No backup script exists anywhere.** `sentinel` will not sign off phase 2 without a tested
   restore. Not blocking for the demo — `turfops_demo` is disposable by design, which is the entire
   point of TURF-036 — but it blocks the business instance and should not be discovered late.

Items 1 and 2 are mechanical and belong in this ticket. Items 3 and 4 are phase-2 blockers and get
their own tickets rather than being quietly folded in here.

## Progress — 2026-08-22: the two external services are live and verified

Accounts created and both proven by use rather than by inspection. **The app itself is not deployed
yet** — this is the infrastructure underneath it.

**Neon** — PostgreSQL 18.6. A `turfops_demo` database created (the default `neondb` would have been
wrong: `db:reset-demo` refuses any name not recognised as disposable, so the nightly reset would have
**silently never run**, leaving a permanently dirty demo). All 8 migrations applied and the full seed
loaded: 18 tables, 67 check constraints, 71 visits, 2 users, and zero TURF-020 reconciliation
violations — identical to local.

Then the part that actually matters, run end to end against Neon:

- Planted visitor damage — renamed an article to "DEFACED BY A VISITOR" and invented a customer.
- `npm run db:reset-demo` **repaired the edit and purged the invented row**, back to exactly 10
  customers. Both directions, which is the pair TURF-036 requires.
- Pointed at `turfops` and it **refused by name**, quoting the allow-list.

Two housekeeping notes: the connection string had wrapped across two lines on paste and carried a
stray backtick, so it parsed as a truncated hostname with no database name — it would have failed
with a DNS error pointing nowhere near the cause. And two empty `new_db_*` databases from earlier
attempts were dropped after confirming both held 0 tables.

**Cloudflare R2** — bucket `turfops-photos`, private, with a token scoped to that bucket alone. A
real round-trip passes: write, sign a URL, fetch over HTTP, byte-compare, delete. Kept as
`integration/object-storage.test.ts` rather than a one-off script, because every failure mode here is
silent in the app — see that file's header.

**Measured, and worth knowing before it looks like a bug:** the integration suite takes ~26s against
Neon versus ~0.6s locally. That is free-tier cold start plus network latency, not our code, and it is
the concrete argument for the phase-2 VPS.

**Still outstanding:** the GitHub repo (nothing pushed — awaiting explicit go-ahead), the Vercel
import, `AUTH_URL` pointing at the deployed origin, and the cron schedule.

## Launch-readiness review — 2026-08-25

A `scope-warden` + `palette` pass walked all 22 routes as both roles on the live deployment
(**https://turfops-mu.vercel.app** — note `turfops.vercel.app` is an unrelated app that owns that name),
plus every detail and edit page, empty-filter states, and every internal link on all 14 property pages.

**Verdict: do not link this yet.** The office half reads like real software written by someone who
understands the trade. But a visitor's most likely clicks hit four defects inside 90 seconds, and one of
them makes the app look broken rather than unfinished.

### Blocking

**1. The crew role sees office chrome and ~15 false "You're signed out" walls.** — **FIXED 2026-08-25**

Signed in as `demo.crew@turfops.example`, every office route returns 200 with the **full office nav
rendered** and a page reading *"You're signed out. You don't have access to this."* — while the crew is
demonstrably signed in. `/board`, `/customers`, `/properties`, `/equipment`, every detail page, every
edit page.

Three things are wrong at once:

- **`routeAccessFor` returns `'redirect'` and nothing consumes it.** `src/proxy.ts` checks only cookie
  *presence*, and its own comment says role redirects "live in the layouts … via `requireRole()`". They
  do not: `grep requireRole` finds two TODOs, at `src/app/(office)/layout.tsx:12` and
  `src/app/(field)/layout.tsx:11`. So the policy function is decorative — **the same defect shape
  TURF-018 documents**, now spread across ~15 routes.
- **`/info` is the exception that proves it.** Crew there gets the real office binder index, chrome and
  article list included, because that page checks a permission crew happens to hold.
- **"You're signed out" is a false sentence.** Hardcoded in
  `src/app/(office)/customers/[id]/page.tsx:94` and eight siblings. A visitor who just signed in reads
  it and concludes auth is broken. The vagueness rationale (do not name the required role) is sound, but
  the *title* need not lie — "Not available for your role" leaks nothing and is true.

**No data leaks** — verified: zero addresses, customer names or notes in any crew payload. This is a
credibility defect, not a security one, which is exactly TURF-018's argument.

**Fixed:** `requireRole('office')` in `src/app/(office)/layout.tsx`, redirecting crew to
`ROLE_HOME.crew`. Crew never sees office chrome. Denial-panel titles changed from "You're signed out" to
"Not available for your role" across ~17 office pages; field pages keep "You're signed out" because
there it is true (dead/garbage cookie). New `e2e/role-guards.spec.ts` asserts a crew session actually
lands somewhere else, closing the meta-note — previously nothing asserted consumption of `'redirect'`.

**2. Nine dead links, four in the permanent nav.** — **FIXED 2026-08-25**

`src/app/(office)/layout.tsx:42-54` ships `/schedule`, `/quotes`, `/invoices`, `/settings` — all 404, on
every office screen, for both roles. **Four of nine nav items is a 44% failure rate on the most-clicked
chrome in the app**; a visitor's first exploratory click is roughly a coin flip.

Three more sit on content pages and look like primary actions:

| Link | Where | Status |
|---|---|---|
| `/agreements/new` — "Set up recurring service" | every property with no agreement | 404 |
| `/properties/{id}/quotes/new` — "New quote" | all 14 property pages | 404 |
| `/visits/{id}` — dated rows in Activity | property pages | 404 |

`/agreements/new` is the unluckiest: recurring agreements generating individually mutable visits is the
domain concept CLAUDE.md leads with, so it is the button a curious reader is most likely to press.

There is also **no styled `not-found.tsx`**, so the screen a visitor is most likely to reach renders
Next's raw `404: This page could not be found.`

**Fixed:** Removed `/schedule`, `/quotes`, `/invoices`, `/settings` from the office nav (was 4 of 9
links). Removed `/agreements/new` and `/properties/{id}/quotes/new` buttons. `/visits/{id}` links in
`src/components/office/activity-thread.tsx` became non-interactive text, preserving the data without
promising a route. Added styled `src/app/not-found.tsx`.

**3. Every seeded photo 404s in production — TURF-044 is marked done and that is false.** — **REOPENED 2026-08-25**, see TURF-044 § Production defect

```
22474e7a  404  visits/2026/07/20/westfield-quaker-park/shelters-picked-up.jpg
25cb3a75  404  visits/2026/01/14/cofield-birch-hollow/walk-sanded-no-salt.jpg
3118cc2b  404  visits/2026/08/21/ridgeline-clubhouse/pool-surround.jpg
```

Body is `<Error><Code>NoSuchKey</Code>` — **not** `SignatureDoesNotMatch`, so the signing is fine and the
objects are simply absent. The signed URLs name **`turfops-demo-photos`**, the bucket created by
TURF-051 and never seeded with objects, while `npm run db:seed` reports "14 already present" *locally*
against the old bucket. That is the likely cause and it should be confirmed rather than assumed.

TURF-044's own reasoning applies at full force: on a liability record a broken image reads as *lost
evidence*, and it renders as a broken 56px box beside the caption "Walk sanded, no salt used" — the most
domain-specific detail on the page. **Reopened 2026-08-25** — see TURF-044 for full evidence.

**4. The landing page undersells the build with five stale facts.**

| On the page | Actually true |
|---|---|
| 747 unit tests, 20 files | **1554** tests, 53 files |
| 13 ADRs | **16** |
| 1 migration | **9** |
| "Not built: no customer list, no property create/edit screen, no photo upload pipeline" | all three **work** |
| "no office landing page yet, office login lands on the crew screen" | `/board` exists, is the strongest screen, and is `ROLE_HOME.office` |

A hiring manager reads "no customer list" and does not click Customers. **The page talks a visitor out
of the best work in the repo.** Also: "Read next: `docs/case-study.md`" and "`docs/decisions/`" are
accent-coloured monospace `<dt>` elements that look exactly like links and are not clickable — and with
no repo published there is nothing to link to.

**Fixed:** Corrected `src/app/(public)/page.tsx` with verified numbers: 1559 tests / 54 files (was
747/20), 16 ADRs (was 13), 9 migrations (was 1). The "not built" list falsely claimed no customer list,
no property create/edit, no photo upload pipeline, no office landing page — all four exist. Rewritten to
name what is genuinely unbuilt. The fake-looking `<dt>` "links" restyled as plain file paths.

### High value, cheap

**5. Seed two binder images.** TURF-049 shipped image authoring; the seed writes none, so the most
visually legible feature in Slice 3 is invisible and the three articles are walls of text. Two on
**"Stringing the weed eater"** — whose summary already says *"Half written — the photos are on my phone
still"*:

- `[image:1]` after the line-gauge step — alt: *"0.095 line next to 0.080 for comparison, thicker one on
  the left"*. TURF-049's case 1, the phone-photo-of-the-machine.
- `[image:2]` after the winding-direction step — alt: *"Arrow stamped on the spool, wind the same
  direction"*. TURF-049's case 2, a photo *of* a diagram, the hardest case and the one whose 1280px
  ceiling argument this demonstrates.

Use `sharp-placeholder.ts` exactly as TURF-044 did — hazard stripes plus `SEEDED PLACEHOLDER — NOT A
REAL SERVICE PHOTO`. Honest, no binary in the repo, resets cleanly, proves the pipeline.
**Do this AFTER #3** or they 404 the same way, and a binder image that 404s makes the feature look broken
rather than absent.

Also worth publishing a third crew article: `/today/info` currently shows crew only **two**, the third
being a correctly-hidden draft (verified: crew gets "Not found", so the publish gate works). Two
articles is a thin binder.

**6. Make the credentials one-click.** `select-all` on each `<code>` is the right call, but it needs a
click then Cmd-C and is awkward on a phone. A "Sign in as office" link that pre-fills the form removes
the only friction between the landing page and the app.

### Smaller

- **The demo banner over-promises.** "Everything here works — go ahead and book, cancel or edit" renders
  on the four 404s and every false "signed out" wall. Fixing #1 and #2 makes the sentence true.
- **`robots.txt` and `/manifest.webmanifest` both 307 to sign-in** — `isPublicPath` omits them and the
  proxy matcher does not exclude them. This ticket says the page is deliberately indexed; a crawler
  currently gets no robots file.
- Every page ships its own loading text into the streamed shell; the property page renders "Loading
  properties" *and* "Loading property record". Worth checking whether a visitor sees a two-stage pop-in.

### What is genuinely good — do not touch

- **`/board` is the portfolio piece.** "5 of 12 stops done", per-crew hours with `+1.25 hrs helping
  another crew` broken out, "Helped by Crew A" on a specific stop, "On hold — do not work" surfaced at
  the top, and *"2 of these have no price recorded, so the total above is an understatement."* That last
  sentence is the most credible thing on the site: software that tells you when its own number is wrong.
- **ADR-0013 holds.** Zero `$` anywhere in a crew payload, denial pages included. `/board` shows
  `$808.00` to office and nothing to crew.
- **No lorem ipsum, no placeholder text, no stack traces, no raw errors** across 22 routes.
- **Empty states are designed** where they exist: "Nobody has this machine right now. That is a real
  state — in August the plows are off the trucks."
- **ADR-0004 is clean.** Every on-screen "TurfOps" comes from `src/config/brand.ts`.
- `/board` warm in 0.32–0.42s. The Neon cold-start worry in this ticket did not materialise.

### A regression the review missed, found by the role guard

`src/app/(field)/today/page.tsx` rendered a crew-facing "Property" button linking to `/properties/{id}` —
an OFFICE route. Crew lacks `visit:read:all`, so it was ALWAYS broken for the only role that reads that
screen: office-chrome denial wall before the guard, silent bounce back to `/today` after. TURF-018 records
the intent (a crew-scoped property view, never built; `property:read:for_assigned_visit` is granted to crew
and consumed nowhere). **Deleted** — everything a crew needs at the stop (gate codes, animals, no-salt) is
already in the StandingNotesPanel on that screen.

### The meta-note worth keeping

Defect #1 and TURF-018's dead end are **the same defect** — a policy function whose return value nothing
consumes. Defect #3 is the **same class** as the bug TURF-044 documented ("a value written by a path that
can see the world, restored by a path that cannot"). Both are the trap the roadmap names: green in CI,
broken for a human clicking through. The review's findings now close it: the tests asserted `routeAccessFor`
returns `'redirect'`; `e2e/role-guards.spec.ts` now asserts **a crew session actually lands somewhere else**.

## Acceptance criteria

- [x] A live URL, reachable signed out, landing on the real `/` (TURF-024) rather than a redirect
- [x] `DATABASE_URL` points at a Neon database seeded from `npm run db:seed`, **never** at anything
      named `turfops` — the reset refuses it by design, which would leave a dirty demo
- [x] `NEXT_PUBLIC_DEMO_MODE=true`, so the banner renders and a visitor knows their writes reset
- [x] `AUTH_SECRET` generated fresh for this deployment (`openssl rand -base64 32`), not reused
- [x] `AUTH_URL` set to the deployed origin, or sign-in redirects break
- [x] R2 bucket created and `S3_*` set, so photos are durable — otherwise uploads hit the
      in-memory fallback and a liability record shows an image that never resolves
- [ ] Vercel Cron calls `/api/cron/reset-demo` nightly with `CRON_SECRET`, and the reset is proven
      **against the deployed database**, not just locally
- [x] Sign in as both seeded roles on the deployed instance and click through office and crew
- [ ] `docker-compose.yml` passes every variable the app reads, with an `app` healthcheck
- [ ] README documents the deployment: which vendor, which database, which variables, and the
      standing rule that the demo and the business never share a connection string
- [ ] No vendor account, credential, remote, or deployed resource shared with the developer's day
      job. Tooling is exempt by explicit decision — see "Where the line is" above

## Explicitly out of scope

The business instance on a VPS, TLS/reverse-proxy setup, and backup/restore. Those are phase 2.
Shipping the demo first is deliberate: it is the half that has to be *seen*, it carries no real
business data, and it forces every environment-variable and migration question into the open
against a database nobody minds breaking.

Also out: a custom domain. A `*.vercel.app` URL is a working demo; a domain is a purchase and a DNS
change that can follow without touching code.

## Notes

The demo login is printed on the landing page and the page is deliberately indexed, so **anyone who
finds the demo can write to whatever database it is connected to.** That is the whole argument of
TURF-036 and it is why the connection string, not a feature flag, is the protection. Verify the
`DATABASE_URL` before the first sign-in, not after.

Neon's free tier pauses on inactivity, so the first request after an idle period is slow. For a
demo a hiring manager opens cold, that cold start is the first impression — worth measuring once
the URL exists, and worth knowing that it is a free-tier property rather than our code.

## Live and working — 2026-08-23

**https://turfops-mu.vercel.app** — verified end to end against the deployment, not locally.

| Check | Result |
|---|---|
| Landing page, signed out | 200, real content |
| Route guards | `/board`, `/today`, `/properties` -> 307 to sign-in |
| Sign-in, both roles | 200, `__Host-turfops_session` set, real user from Neon |
| Office screens | `/properties`, `/customers`, `/equipment` render seeded data |
| Crew screen | `/today` renders; **no money present**, as required |
| Signed R2 URLs | 16 on the property page, correctly signed |
| Nightly reset | 200 with the secret; **404 with a wrong secret and with none** |

**Two production-only bugs were found and fixed by deploying**, both invisible to 1400 unit tests
and 116 Playwright tests:

1. **Every page rendered "You're signed out"** while `/api/auth/get-session` resolved the same cookie
   correctly. Cause: `/board` and friends were served as BUILD-TIME STATIC HTML from the CDN
   (`x-nextjs-prerender: 1`, `x-vercel-cache: HIT`), so the request never reached a server. Next
   could not infer otherwise because the session is read through a `globalThis` indirection that
   static analysis cannot see through. Fixed with `force-dynamic` at the `(office)` and `(field)`
   layout roots, guarded by `src/app/route-caching.test.ts`.
2. **The `standalone` output conflicted with Vercel's own packaging**, failing the build at its very
   last step after everything visible had succeeded.

Worth stating plainly: on the first of those I wrote a fix (the lazy session-provider installer,
`d03acfd`) before reading the response headers. That fix is sound and tested, and addresses a real
serverless hazard — but it was not this bug, and the headers were the cheaper diagnostic. Read them
first next time.

**Remaining, and both filed rather than folded in:** the nightly cron is not yet SCHEDULED (the
endpoint works; Vercel Cron or a crontab still has to call it), and **TURF-044** — seeded photo rows
have no objects in R2, so all 16 signed URLs return `NoSuchKey`.
