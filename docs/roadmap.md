# Roadmap

Ordered build plan. Each numbered slice gets its own design → plan → implementation cycle.
Nothing below is committed until its own brainstorm approves it.

## The unifying insight: it's all job costing

Seven requested features need the same underlying record — **who did what job, on what
equipment, from when to when, for how much revenue**:

- equipment assignment and right-sizing
- arrival and departure times
- revenue per worker-hour
- drive-time analysis
- dual-service bundling (lawn + landscape at one address, one trip)
- account keep/drop profitability
- crew color-coding and cross-crew help on the master list

Capture that record well and all seven become **queries and screens over one dataset**.
Capture it badly and they become seven half-features that don't reconcile.

**Design rule: build the data to run the analysis, even when the analysis ships later.**

---

## Slice 1 — Property record + visit tracking

The spine, and the portfolio centerpiece. Everything else hangs off it.

- Customers and properties as separate tables (commercial accounts have many properties).
- Divisions as a table seeded with Lawncare / Landscape / Snow, user-editable.
- Standing crew notes per property — replaces the paper in the truck.
- Visits with status `scheduled → in_progress → complete`, plus `skipped` and `canceled`.
  `skipped` is mandatory: rain days are routine and a system without it gets lied to.
- Job-costing fields captured from day one: assigned crew, labor hours, equipment used,
  revenue, arrival/departure timestamps, cross-crew help recorded **per visit** (not per
  property — that's what makes "crew 1 helped crew 2 today" work).
- Nullable `agreement_id` so recurrence is additive later, not a restructure.
- Photos with explicit uploader and source (`crew` | `customer`).

### Status as of 2026-08-22: built, with two named gaps

The spine is right and most of it now ships. **Every ticket status was re-verified against the
filesystem and the live database on 2026-08-22** rather than carried forward — TURF-002, 005, 006,
007, 008, 009, 010, 013, 022, 023, 027, 031, 032, 033 and 036 all read `todo`, `partial` or
`in-progress` while their code had shipped, several of them days earlier.

**That drift is the same failure TURF-023 was filed about, with the sign reversed.** It was filed
because tickets read `todo` for work that was genuinely unbuilt; it recurred because they read `todo`
for work that was built. Either way the tracker disagreed with the code, which is the
"information in three places that disagree" problem this product exists to solve, reproduced in our
own documentation.

**One gap remains, and one closed later than the tracker said:**

- ~~Better Auth is not wired~~ — **wired; TURF-011 closed 2026-08-22.** `src/instrumentation.ts`
  installs `betterAuthSessionProvider` over the fail-closed `denyAllSessionProvider`, `role` and
  `assignedCrew` are denormalised onto `sessions` with `input: false` so a caller cannot post their
  own role, and Playwright signs in through the real form once per role. This item sat at "not wired,
  the largest single remaining item in Slice 1" long after it shipped, and was caught during the
  deployability review — along with four page comments still telling readers every guard denies.
  Same failure as the earlier reconciliation: the tracker disagreed with the code.
- **`visits.crew_size` does not exist**, so `labor_hours` cannot be audited — two people for two hours
  and one person for four are indistinguishable, and that ambiguity corrupts revenue-per-worker-hour
  for the whole crew that week (TURF-004, TURF-020).

Everything else in Slice 1 is reachable by a human clicking through, which is the only definition of
done this project accepts.

**Shipped and verified**

- All Slice 1 tables in one migration, `drizzle/0000_slice1_core_schema.sql`, with
  `drizzle-kit check` reporting no drift.
- Visit status transitions, money (microdollars), date/time and `Result` as framework-free
  domain logic. **1391 unit tests in 43 files**, all mocked and all fast (~2.3s).
- **Integration tests against real Postgres — TURF-034, done 2026-08-22.** `npm run test:db`,
  **23 tests**, opt-in by name so the mocked loop stays at ~2s. Creates a scratch database, replays
  every migration from empty (a migration test in its own right — `drizzle-kit check` catches drift
  but not a migration that cannot execute), asserts inside always-rolled-back transactions, drops it.
  Carries both-direction regressions for the three constraint defects that shipped through a green
  suite, plus a generic per-table sweep so a table added in a future slice is covered the day it
  exists. This closes the gap that a mock cannot see a check constraint, a unique index, or a column
  default — previously the least-tested logic in the project.
- Role model, permissions, guards, route policy, crew field-level money redaction — written
  and tested (ADR-0013).
- **Eighteen routes** as of 45714db: `/` (landing), `/sign-in`, `/today` (crew), `/board` (the
  office day board), `/properties` + `/properties/new` + `/properties/[id]` + `[id]/edit` +
  `[id]/visits/new`, `/customers` + `/customers/new` + `/customers/[id]` + `[id]/edit`,
  `/equipment` + `/equipment/new` + `/equipment/[id]/edit`, and the auth handler. Every app
  screen reads real queries. `/` is a real landing page as of TURF-024 — it was the Next scaffold
  placeholder until then, which meant the first unauthenticated screen said nothing about an app
  that works — and it is now declared public, so a signed-out visitor actually reaches it.
  The office can now schedule, cancel and reschedule work, and edit properties, crew notes and
  customers; `createVisit`, `cancelVisit` and `rescheduleVisit` were written and tested with zero
  callers until TURF-008 wired them.
- Geocoder, file store and notifier adapters, each with a `fake.ts`.
- Demo dataset, `npm run db:seed` — 3 divisions, 2 crews, 10 customers, 16 properties, **71
  visits, 185 status events**, 14 photos, 2 accounts, plus Slice 2's 16 equipment rows and their
  assignment history. Idempotent, executed against real Postgres. The 71st visit is deliberate: a
  `scheduled` stop at the suspended account on today's route, because without it the field hold
  block had nowhere to render and the feature was invisible to anyone clicking through.
  **It does not delete** (see `src/db/seed/index.ts`), which is safe for a database that doubles
  as the owner's real one and is also why a re-seed cannot clean up rows a demo visitor creates —
  the risk `sentinel` raised and TURF-036 tracks.
- Playwright: **78 passed, 0 failed, 60 skipped** as of 45714db, and exactly **one** remaining
  `test.fixme`
  (`e2e/screens.spec.ts:71`), blocked on activity-thread pagination rather than on the office
  landing page. Coverage includes sign-in, the denied state, every screen on real data, and the
  offline queue.

**Counts above are anchored to 45714db and have moved since.** Verified 2026-08-22 by running the
suite rather than reading the last figure: **1391 unit tests in 43 files pass**, **27 routable files
under `src/app` (24 pages + 3 route handlers)**, **seven migrations** (0006 adds the information section).
Playwright: **116 passed, 0 failed — and the flake is fixed at the cause, not retried around**
(TURF-039, closed). It was never slowness and never the shared database: `test.skip` on a describe is
evaluated per test and does **not** skip `beforeAll`/`afterAll`, so the `field-mobile` project — which
skips every fleet test — still ran a prefix-wide `delete` concurrently with the office project's tests
and removed the row mid-assertion. Six consecutive clean parallel runs, three against each database.
The same latent shape was fixed pre-emptively in four other specs and the rule is now recorded in
`e2e/test-prefix.ts`. Demo dataset
unchanged: 71 visits, 185 status events, 14 photos, 10 customers, 16 properties, 2 crews, 16
equipment, 10 assignments, plus Slice 3's 3 categories and 3 articles. **Nothing is deployed
anywhere** — no remote, no `vercel.json`, no cloud resource of any kind. TURF-041 is the ticket, and
it targets the public demo first.

**Remaining before "Slice 1 is done" is true**

| Gap | Ticket |
|---|---|
| ~~Better Auth schema change, then wiring — the current blocker~~ — done 2026-08-22: schema per ADR-0012, provider installed in `src/instrumentation.ts`, role on the session with no per-request lookup | ADR-0012, TURF-011 |
| ~~No sign-in page exists anywhere in the app~~ — done: `/sign-in` on real Better Auth | TURF-021 |
| ~~`/` is not in `PUBLIC_PREFIXES`, so the proxy redirects a signed-out visitor off the landing page~~ — done: `/` is public at `route-policy.ts:28` | TURF-024 |
| ~~No photo upload path: no action, no route handler, no resize or compression~~ — done (TURF-022): upload action, route handler, resize/compress. Also fixed a defect that made the feature invisible — the property page passed no `fileStore`, so **no photo rendered at all**, including all 14 seeded ones | TURF-022 |
| ~~`createVisit` has zero callers; "Add job" is a dead end~~ — done: `/properties/[id]/visits/new`, plus cancel and reschedule inline on the activity thread. Cancelling requires a reason from the enum, which doubles as the accident guard AND produces a report | TURF-008 |
| ~~No `/customers` list or detail route~~ — done: list, detail, create and edit. An account opens from a NAME ALONE, because refusing to create one until an email exists is how a 7am phone call becomes a sticky note | TURF-009 |
| ~~No property create/edit route — so the geocoder adapter has no caller~~ — done: `/properties/new` and `[id]/edit`, which is what finally gave the US Census geocoder a caller. Coordinates are cached once at creation and never recomputed | TURF-010 |
| ~~Office crew-note editing does not persist~~ — done: an inline editor on the property record for the one-line 4pm edit, writing the same column as the full form. Newlines preserved verbatim in both directions | TURF-002 |
| ~~Crew Complete / Skip do not persist~~ — done (TURF-013): durable outbox, verified against live Postgres, survives a reload | TURF-013 |
| ~~Cross-crew help had a table, constraints and seed rows and no way to record it — and `/board` credited an assisting crew's hours to NOBODY, understating their day by 38% on the seeded route while cancelling out of every total~~ — done 2026-08-24 (TURF-045): office-only capture on the completed visit's row, assist hours as their own figure rather than blended into the crew's own, and a board column for a crew whose whole day was helping someone else | TURF-045 |
| Note presets and the scope checklist persist but only as TEXT on `crew_note` — so presets are still not reportable, which is their whole justification | **TURF-025** |
| A permanently rejected write can be seen but not cleared; the outbox has no discard operation | **TURF-026** |
| ~~No service worker — a crew who force-closes in a dead zone cannot reopen the app at all~~ — done (TURF-027): hand-written `public/sw.js`, the crew screen boots offline, caching allowlisted to one literal path for crew viewers only, with an escalating staleness notice | TURF-027 |
| High-stakes flags: the **acknowledgement gate is declined** (ADR-0016) and TURF-028 is rewritten around what replaces it. **Items (a), (b), (c) done and (e) resolved.** `no_salt` carries what is permitted instead (migration `0005`), so a driver on ice has an action that is neither violating the flag nor leaving a hazard; flags are scoped to service type, so a salt warning no longer cries wolf on a July mow; flags are carried onto the route row, so the night can be planned from the list at 03:40; and the notes panel now carries its own date, separate from the route's freshness. **Only (d) remains and it is BLOCKED**: it specifies a check on the Complete/materials path, but there is no materials capture on the crew screen at all — `materials_used` has one writer and the field UI never sends it, so a crew today cannot record that they salted. That capture is a feature needing `green-thumb` and `field-scout`, not a check | **TURF-028** |
| ~~No signed-in office landing page; `ROLE_HOME` sends office users to `/today`, a crew screen~~ — done: `/board`, the office day board, and `ROLE_HOME.office` points at it. Before that the owner's own signature view was invisible on the first screen after signing in, because `/today` strips money server-side by design | TURF-023 |
| 1 e2e test remains `test.fixme` (`e2e/screens.spec.ts:71`), blocked on activity-thread pagination — **not** on the office landing page, which was the earlier diagnosis | — |

**Recorded substitution:** TURF-007 specified `/field/visits/[id]`; we shipped `/today`. A crew
works a day, not a URL, so the substitution stands — but the ticket now disagrees with the app,
and TURF-023 carries the reconciliation.

**Why this section exists.** `redline`'s third pass asked whether the remaining work was
captured by tickets. It was not: five things were unbuilt *and* unticketed, which is how a
roadmap starts overstating what shipped. TURF-021, TURF-022 and TURF-023 close that, and this
table is the ledger they close against.

## Slice 2 — Suspended status, equipment, and assignment

Small, immediately useful, no dependencies.

- **Customer status including `suspended`** for non-payment, with a hard visual block on
  the field screen so crews know not to work. Cheap to build; prevents unpaid work.
- Equipment list, easily edited.
- Crew↔equipment assignment **with reassignment history** — needed to compare
  before/after when testing whether a crew does better on a smaller or larger mower.
- Master address list, color-coded by crew, filterable by status.

### Status as of 2026-08-21: three of four bullets done

Shipped in **c509de8**. Verified live against seeded data, not inferred from tests.

| Bullet | State |
|---|---|
| 1. Suspended status + hard field block | **Done.** The block removes **Start** rather than disabling it, and blocks *starting only* — a crew mid-lawn has already done the work, and refusing that write would destroy the only copy of the liability timestamps. The way past it is a phone call to the office. No money crosses into the field view model: the hold is three literal strings, so there is no seam for "owes $840". Verified live — crew sign-in renders the hold at Stop 4 with zero money in visible text |
| 2. Equipment list, easily edited | **NOT DONE.** Schema, migration 0002 and 16 seeded rows exist and are correct. **Nothing in the app reads or writes either equipment table** — no route, no query, no action. It was also untracked until now: **TURF-032** (fleet list + editing) and **TURF-033** (assignment UI) |
| 3. Crew↔equipment assignment with history | **Done at the data layer, no UI.** `crew_equipment_assignments` with `assigned_on` / `released_on` / `reason`. Assignments close when a machine physically **moves**, with no season logic — so trucks and trailers stay open across the season boundary while plows close. The payoff query runs: Crew A is 13% faster per 1,000 sq ft on the 52" stander (0.172 hrs) than the 36" walk-behind (0.197), and that comparison exists **only** because the assignment row closed when the machine moved on 5/31. Writable by the seed alone (TURF-033) |
| 4. Master address list, colour-coded by crew, filterable by status | **Done.** `/properties`, office-only. Two separately named filter axes — `account` defaults to *all* so suspended rows are flagged rather than hidden, `service` defaults to *active*. Crew colour is a pure function of the normalised crew label, never of which crews happen to be present, so a colour does not shift when a crew has no work. Filters are plain links: zero client JS, and the view is shareable by URL. Deliberately no revenue column |

**Equipment questions settled before migration 0002 was applied anywhere.** `green-thumb` ruled and
`bedrock` applied: `hourly_ownership_cost_micros` dropped entirely (**ADR-0014** — hours are never
measured, so the figure was price ÷ guessed life ÷ guessed hours, three guesses erring in one
direction, and a 2–3x error *flips* the decision it existed to inform); `plow_truck` dropped in
favour of a nullable self-FK `parent_equipment_id` (`set null`), because an operator says "Truck 3",
not "the plow truck", and a plow has its own price, its own failures, and moves between trucks
mid-season; `blower` split into leaf and `snow_blower`; `hand_tool` dropped for `cutting_tool`,
`spreader` and `leaf_loader`. The enum is 21 values.

**A seed defect worth remembering.** The suspended-customer feature was fully built and fully
tested while being **invisible in the running app**: the suspended customer's only visit was
`canceled` and dated 2026-06-26, so the hold banner had nowhere to render. The seed comment claimed
that customer row "was added to make that demoable" — it was not. Fixed by adding a `scheduled`
visit at 86 Wrenfield Ct on Crew A's live route, because the case worth showing is a crew
**arriving** at a stop they must not work, not the office having already handled it. The general
trap, recorded in `docs/case-study.md`: a feature can be green in CI and unreachable by a human
clicking through, and for a portfolio piece unreachable is indistinguishable from unbuilt.

## Slice 3 — Information section

Self-contained; good standalone win. A small CMS for shop processes and tutorials:
end-of-day shop lockdown, pre-work stretching, how to string the weed eater.
Categories, articles, images, video embeds. Offline-cached on the tablet. Reachable from
the tablet/mobile field app and the shop office.

### Status as of 2026-08-22: increment 1 shipped (migration 0006)

**Built:** categories, articles, drafts, `audience` (all / crew / office), a reader on both sides, and
authoring. Seven routes — `/info` plus new, detail, edit and categories in the office; `/today/info`
plus the article page for the crew. 15 e2e tests.

**Three decisions worth knowing before extending it:**

1. **Constrained markdown, parsed by us, no dependency.** A markdown library allows HTML passthrough
   and therefore needs a sanitizer, whose allowlist *is* the security of the feature — the same
   argument `public/sw.js` makes for hand-writing the caching policy rather than taking Workbox. The
   parser returns an AST that the renderer maps to **React elements**, so the XSS surface is
   structurally absent rather than sanitized: there is no code path from a stored body to markup.
   The parse never fails — unsupported syntax renders as the text the author typed, which is what lets
   an owner write on a phone without being blocked by syntax.
2. **Two route trees over one dataset**, because two route groups cannot both own `/info`. The crew
   reader lives under `/today`, which means `route-policy.ts` needed **no edit** and the service
   worker's caching stays scoped to the subtree it already knew about.
3. **Plain `<a>`, not `<Link>`, on every crew link.** A soft navigation fetches an RSC payload, and the
   worker refuses to cache RSC by design — that refusal is what keeps office revenue off a crew
   tablet. A `<Link>` would fail offline against a document sitting in CacheStorage: provably cached,
   functionally useless, and passing every online test.

**Deliberately rejected, with reasons recorded:** search, tags, hierarchy, revision history, comments,
read receipts, scheduled publishing, WYSIWYG, PDF attachments. Two of those matter beyond YAGNI —
read receipts are the same unattributable consent-shaped record **ADR-0016** declined for high-stakes
flags (we do not know who is holding the tablet, TURF-038), and comments belong to Slice 5, which owns
read state and delivery.

### Status as of 2026-08-24: increment 2 shipped — offline pinning

**Built:** the service worker now caches pinned binder articles and the binder index for a crew
viewer, prunes an article the moment it is unpinned, and the crew reader carries a "Saved on this
device" badge so pinning has a visible effect before the dead zone rather than only in it.

**Three decisions worth knowing:**

1. **An allowlist of SLUGS, not a path pattern.** `/today/info/*` would have matched every article,
   including an `audience: 'office'` draft about pricing. `getPinnedInfoPaths` already filters to
   published, crew-visible, pinned rows — but the worker must not TRUST that, because a page is not
   permitted to name a cacheable path. The app sends slugs; the worker holds the list, re-checks the
   viewer role, and rebuilds the path from its own prefix constant. Same reasoning as the
   single-literal `/today` rule, and the same fail-closed default: an unknown list caches nothing.
2. **The binder INDEX is cached too, and it is load-bearing.** Without it the pinned articles are
   provably on disk and functionally unreachable — a crew taps "Shop info", gets the offline
   fallback, and never arrives at the document. That is the same trap the plain-`<a>` decision avoids
   one layer up.
3. **Unpinning DROPS the cached copy.** Not housekeeping: an article is usually unpinned because it is
   *wrong* — a superseded lockout procedure, a torque spec that changed — so continuing to serve it
   from disk means the tablet hands out instructions the shop has retracted. Same hazard as a stale
   route, so the list is reconciled on every announcement rather than only added to.

**Two honest limits, both stated rather than smoothed over.**

The worker caches on first visit while online, so a pinned article the crew has never opened is not on
disk yet. The badge says "Saved on this device", never "always available".

And three asynchronous things must line up before an article can be cached: the worker controlling the
page, the viewer role announced, and the slug list announced. Each is a `postMessage` to a worker the
browser may have let go idle, so a crew who opens the app and taps straight through can have that one
fetch refused — the worker will not cache a slug it has not been told about, and it has no reason to
fetch the document again. Found as an e2e failure that appeared only under full-suite load, and I
misdiagnosed it twice before instrumenting it. The practical exposure is small — the crew opens the app
at the shop and the list lands long before they reach a dead zone — but the badge currently promises
more than the device holds, which is the part that matters. Filed as **TURF-047**.

**Testing note worth keeping.** `public/sw.js` had no test at all before this — the one file where a
mistake is both invisible and durable, and whose own header says the caching policy *is* business
logic. It now has 23, run against the real shipped source in a sandbox. The e2e also needed
correcting: `page.route().abort()` does not work for these assertions because the worker intercepts a
navigation *before* Playwright's network layer, so the first version passed with pinning entirely
disabled. `context.setOffline` alone is the honest switch, verified by disabling the pinning branch
and watching the article return 503.

**Still to come:** images through the existing photo pipeline, and video with its own ADR.
`info_article_images` ships as a table with no upload path.

## Slice 4 — Manual trip and arrival logging

### Status as of 2026-08-27: BUILT and deployed

Both halves shipped and are live on the demo:

- **Arrival / departure timestamps** — written by `completeVisit`, correctable after the fact by the
  crew (TURF-059). `timestamp_source` carries `'manual' | 'geofence'` so a later automatic writer
  fills the same columns.
- **Per-vehicle daily odometer** (TURF-060) — `equipment_daily_logs` (migration 0009), a
  `recordEquipmentLog` Server Action, a crew prompt on `/today` that appears once any stop is closed
  and never gates anything, and an office gap report on `/equipment` naming the trucks with no
  reading. `odometer_source` carries `'manual' | 'telematics'`.

**Two things Slice 4 changed beyond its own scope**, recorded because they are load-bearing for
later work:

1. **The outbox now carries non-visit writes.** `OutboxEntry.visitId` became a discriminated
   `OutboxTarget`, because an odometer row is keyed by `(equipment_id, log_date)` and has no visit.
   Any future queued write that is not about a visit inherits that.
2. **Crew gained two scoped equipment permissions** — `equipment:read:assigned` and
   `equipment:write:daily_log`. `equipment:read:list` and `equipment:write` remain crew-forbidden by
   the module-load invariant, because the fleet list carries `purchase_price_micros`.

**Not built, deliberately:** the shop-return (third) odometer reading. Decorative, and a third field
is what makes foremen abandon the first two.

---

**Decided: manual entry now; geofencing deferred to a later phase.**

Crews enter these by hand:
- arrived at property
- departed property
- odometer at day start, day end, and arrival back at the shop

**Note (2026-08-26):** Parts of the text below are stale. The arrival/departure source-enum
work described here **already shipped** in migration 0002 — `timestamp_source` exists,
`arrival_source` / `departure_source` columns exist, and `completeVisit` writes them. See
TURF-059. Odometer is **per-vehicle not per-visit** (per-visit would misattribute miles in
the cross-crew-help case). And odometer's second source value is `'telematics'` not
`'geofence'` — a geofence cannot read a dash. See TURF-060 for the corrected design.

The schema is **identical** whether a human or a geofence writes it — only the source
differs. Every timestamp and odometer row carries `source: 'manual' | 'geofence'`, so
adding automatic capture later means adding a writer to existing fields, and lets you
compare accuracy between the two.

### Deferred to a later phase: geofenced arrival + auto mileage

When revisited, prefer **geofenced arrival detection** (one location check on arrival)
over continuous breadcrumb tracking. Reasons:
- Continuous GPS drains a tablet battery by mid-afternoon — a dead device is a crew with
  no software. This is a hard `field-scout` constraint.
- Employee location tracking is regulated and requirements vary by state; several require
  written employee consent and some restrict off-hours tracking.
  **Confirm state consent rules before building this, regardless of approach.**

## Slice 5 — Worker ↔ office messaging

Its own subsystem, not a bolt-on to a job screen. Crews report unexpected delays; office
pushes updates out. Needs read state, offline queueing, and notification delivery.
Email + web push only — SMS is out of scope.

## Slice 6 — Profitability analysis

Last, because it needs a season of accumulated data to be anything but noise.
Build the capture in slices 1–2; build the dashboards here.

**Increment 1 shipped 2026-08-27: `/costing`.** Equipment right-sizing and revenue per worker-hour,
in that order, on the seeded season. Four things worth carrying forward:

1. **The right-sizing figures moved** from the numbers recorded further down this section, and the
   reason is the seed grew rather than the query changing: Crew A is now **0.168 on the 52" Toro
   against 0.200 on the 36" walk-behind, a 19% difference** over 21 and 8 mows. The comparison still
   only computes because the assignment row closed when the machine moved.
2. **Assist hours are asymmetric, and getting it wrong is easy.** Hours a crew GIVES to another
   crew's visit are added to its own denominator; hours it RECEIVES are not subtracted. Verified
   against the live rows rather than assumed: `visits.labor_hours` is exactly `elapsed × crew_size`
   for every assisted visit, so the helper's time was never in it and there is nothing to take out.
   A by-hand query that ignored assists reported Crew A at **$56.48/hr**; the honest figure is
   **$53.68**, so the gap between the crews is WIDER than the naive query said. A review refused to
   endorse the number until it was proven, which is the only reason it was caught.
3. **Nothing is quoted below 5 visits**, and a suppressed row is still listed with its count. The
   threshold lives in `job-costing-view-model.ts` so a second report cannot disagree with this one.
4. **The population is on the screen** — 51 of 53 completed visits — because a reader who cannot see
   the denominator has to assume the report covers everything.

Still unbuilt here: account keep/drop, dual-service bundling, drive-time analysis, and per-property
revenue per hour.

- Revenue per hour by crew, property, equipment, and division — drive time included. Note this is
  **revenue** per hour, which is measured. There is no cost per machine-hour to pair it with; see
  the right-sizing bullet and ADR-0014.
- **Account keep/drop analysis:** is a property worth servicing given a slower crew's
  time plus drive time? Should a different crew take it, or should it be dropped?
- **Dual-service optimization:** flag addresses where lawn and landscape work could be
  done in one trip, saving time and fuel. Needs reliable per-visit duration data first.
- **Equipment right-sizing:** does this crew do better with a smaller or larger mower?
  **The reassignment history now exists** (`crew_equipment_assignments`, Slice 2, migration 0002)
  and the query is **proven against seeded data** — Crew A at 0.172 hrs per 1,000 sq ft on the 52"
  stander versus 0.197 on the 36" walk-behind, a 13% difference, and it only computes because the
  assignment row closed when the machine moved on 5/31. **It is surfaced in no UI**: the tables have
  no readers at all, so the insight is reachable only by running SQL by hand (TURF-032, TURF-033).
  What ships here is the screen, not the capture. **The screen shipped 2026-08-27** — see increment 1
  above, which also carries the corrected figures; the 0.172/0.197 pair below predates the seed's
  current mowing history and is left as written rather than silently edited.

  **This ships on the speed number and the trailer-fit constraint alone.** There is deliberately no
  cost per machine-hour: `hourly_ownership_cost_micros` was dropped before migration 0002 was
  applied anywhere, because hours are never measured in this operation and a figure built from
  guessed inputs, stored as an exact integer, launders a guess into an authority (**ADR-0014**).
  Do not plan a dashboard around a cost-per-hour column; it does not exist and is not coming back
  unless hour meters start being read (TURF-030, which does not assume they will).

### Two cautions on the per-worker metric

**Decided: profitability numbers are office-only, never crew-visible.**

1. **It measures job mix as much as worker performance.** An 8-hour day at $40/hr versus a
   5-hour day at $100/hr may reflect *which route each worker was assigned*, not their
   efficiency. To measure efficiency, compare workers on the **same properties**, or track
   estimated-vs-actual time per job.
2. **Name it honestly.** Label it "revenue per hour by assignment," not anything that
   reads as a performance score. This is the feature most likely to damage crew trust if
   it feels arbitrary — which is the second reason it stays office-only.

---

## Slice 7 — Sales

Added 2026-12-29 at the stakeholder's request. One company's own sales; still not multi-tenant.

One record followed end to end: where a lead came from, what was quoted, whether it was won, and what the
work earned. The last part already exists as job costing, so this slice can answer which advertising
brings in profitable customers, which a separate CRM cannot. In order:

1. **Leads and CRM** (TURF-089): the call list, history, and turning a lead into a customer.
2. **Quotes and sales tracking** (TURF-093): sent, won or lost and why, win rate, value of open quotes.
3. **Automatic follow-up** (TURF-090): a public quote form, an instant reply, reminders, a morning email, and
   a settings page where any owner enters their own business, website and email domain.
4. **Invoice follow-up** (TURF-091): who owes what, with reminders until it is paid. Not a billing system.
   Fed by QuickBooks Desktop (TURF-092), so nothing is typed twice.
5. **Referrals:** who sent whom, and a credit once the first job is done.
6. **Advertising:** cost per campaign, then cost per lead, per customer, and profit. Results only: running
   the ads stays with the ad platforms.

---

## Route sequencing — shipped 2026-08-28

**The office can reorder today's stops** (TURF-068). `visits.display_sequence`, migration 0010:
nullable, so null falls back to the standing `properties.route_sort_order`, and layered above it in
the day's ORDER BY so today's dispatch decision wins. Written in gaps of ten; reordered from a button
pair on each `/board` row, gated on `visit:write:schedule`.

**This is one axis of dispatch, not "route management done."** It changes only TODAY, and only for one
crew at a time. Standing route order is still written by nothing but the seed — deliberately, because
editing it is a ~150-row bulk operation done rarely, and the trigger for a route-editor screen is that
becoming common. Also still unbuilt: crew size on the board (TURF-020) and materials capture
(TURF-028d), both standing Slice 1 gaps this does not touch.

**ADR-0009 holds and was not superseded** — it specified this escape hatch itself ("when that need is
real, the fix is a sequence on the visit rather than an optimizer") and a consequence was appended
rather than the decision rewritten. No routing API, ever.

---

## Accepted, not yet scheduled

Work that has been ruled on and ticketed but does not belong to a numbered slice, either because
it is cross-cutting or because its capture and its payoff land in different slices. **Nothing in
this section is built.** New section as of 2026-08-21 — before it existed, this work had nowhere
to sit but a slice it does not belong to.

| Work | Ticket | Where it lands |
|---|---|---|
| ~~The public demo's office login can write rows that persist and that the seed cannot remove~~ — **done 2026-08-22.** `turfops_demo` exists and is migrated through drizzle-kit; the reset purges a visitor's invented rows **and restores the ones they edited**, both proven on the real demo database; and a fully authorized reset aimed at `turfops` refuses. **One clause stays binding**: no person-shaped record on the public demo, which constrains the employee-profile work below rather than being discharged | **TURF-036** | Closed |
| ~~Integration tests against a real database~~ — **done 2026-08-22.** `npm run test:db`, 23 tests against a scratch database that replays every migration and is dropped after. Both-direction regressions for all three shipped constraint defects, plus a generic per-table sweep. Verified non-vacuous by reverting migration 0004 and dropping a constraint and confirming each fires by name. Documented in README as a pre-merge step, since no CI exists | **TURF-034** | Closed |
| ~~The e2e suite races itself~~ — **done 2026-08-22.** Cause was an unguarded `beforeAll`/`afterAll` in a project that skips the tests, not the shared database. Fixed in five specs; the rule is recorded in `e2e/test-prefix.ts` | **TURF-039** | Closed |
| Ad hoc price escalators and modifiers, per job **and per invoice line**. Requested 2026-08-22. The per-line half has nothing to attach to — **no invoice table exists** — and the arithmetic is exactly what ADR-0005's round-once rule governs | **TURF-040** | Per-visit adjustment could ship early and standalone; the invoice-line half waits for invoicing |
| **Deploy the public demo** — Vercel + Neon + R2, `turfops_demo`, nightly reset via Vercel Cron. Nothing has ever been deployed anywhere. Hard constraint: **no vendor account, credential, remote, or deployed resource shared with the developer's day job** — hence R2 rather than AWS S3. Developer tooling is exempt by explicit decision. Audited 2026-08-22 and the artifact is already clean; notably the hand-rolled SigV4 adapter reads only `S3_*`, so it cannot pick up an ambient `AWS_PROFILE` the way an AWS SDK's credential chain would | **TURF-041** | Next up. The portfolio half of phase 1 |
| **The Docker image has never been built or booted.** Portability rule 2 claims the Dockerfile is maintained from day one; that is currently a claim about a file, not an artifact. Docker was not running during the audit | **TURF-042** | Blocks phase 2, not the demo |
| **No backup exists, and no tested restore.** `sentinel` holds a veto on phase 2 for exactly this. A Postgres dump alone restores rows pointing at R2 objects that are gone — a liability record that looks complete and is not | **TURF-043** | Blocks the business instance going live |
| The crew cannot record materials at all — `materials_used` has one writer and the field UI never sends it. Blocks TURF-028 (d), and it is the snow liability record | **TURF-028 (d)** | Needs `green-thumb` on what a snow crew records at 4am and `field-scout` on the input |
| Business credentials (pesticide business licence, GL / auto / workers' comp, registrations, DOT) with expiry alerting | **TURF-035** | Table can ship early and cheaply; the alerting needs Slice 5's `Notifier` delivery to be real |
| Employee / crew-member profiles and individual certifications — **UNBLOCKED 2026-08-31, re-scoped, not yet built.** The owner answered the blocking question: he knows who takes which truck, they rarely switch, and he wants the OPTION to note it. So it is **two halves that must not be collapsed** — a STANDING crew-membership table (mirroring `crew_equipment_assignments`, ~5-10 rows a year, right for mowing season) plus an OPTIONAL per-visit note (right for snow, where composition differs every night and the driver is often a subcontractor with no row). `green-thumb` and `scope-warden` disagreed on the re-scope; the owner chose both halves. Staleness must be VISIBLE — the roster renders its 'as of' date and says so past a season — because a stale standing record fails invisibly. The PII review is CLOSED (`docs/security-baseline.md` § the person-shaped boundary): nothing person-shaped on the public demo, permanently; gate by seed and never by flag. `visits.crew_size` stays and must be able to DISAGREE with the roster | **TURF-069** | Phase 2 only. Needs `PURGE_ALL` in `seeded-ids.ts` FIRST. Shares TURF-035's alert mechanism. Lets TURF-038 ship FIRST with names-only fields |
| Nobody knows who was driving — snow subcontractors break every crew-attribution assumption, so any feature needing a *named* actor is device-level today | **TURF-038** | Cross-cutting. Blocks nothing in Slice 1; precondition for per-worker profitability and for any sign-off record (ADR-0016). Settle with the employee-profile PII review above |
| Where snow may not be piled — septic field, hydrant, garage door, neighbour's sightline, April turf. More disputes and more real damage than a missed access code, and the damage is done by the FIRST push | **TURF-037** | Small. A flag the set is missing; lands with or just after TURF-028's flag work |

**On TURF-035's sequencing specifically.** `green-thumb` ranked it below the three open Slice 1
liability gaps — TURF-022 (no photo upload path, and for snow those photos *are* the
slip-and-fall defence), TURF-027 (no service worker), TURF-028 (high-stakes flags never
acknowledged). Two of those three have since shipped, and the third changed shape: `green-thumb`
declined the acknowledgement gate on 2026-08-22 (**ADR-0016**), so what remains of TURF-028 is
sharper flags rather than a consent record. Its highest-value piece — `no_salt` carrying *what is
permitted instead* — is now the cheapest open liability item in Slice 1. But the capture is a small
table that is useful the moment a date is entered,
because the owner can at least look at it. Splitting capture from alerting is the same
build-the-data-now pattern this roadmap's opening design rule already commits to.

## Requires the customer portal (recorded in CLAUDE.md as future direction)

- Customer-uploaded photos of concerns — untrusted external upload, needs moderation, and
  is a *request* rather than a service record.
- Customer notifications — **email-first, push as a bonus, never push-only.**
