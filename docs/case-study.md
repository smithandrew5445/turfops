# TurfOps — case study

**Field-service management for a lawncare, landscaping, and snow-removal operation.** Next.js
16, TypeScript strict, Postgres, Drizzle. Built to be a portfolio piece *and* the software the
owner actually runs the business on — which is why most of the interesting decisions in it are
about cost and durability rather than features.

TurfOps is a placeholder name. It lives in exactly one file.

---

## The hardest problem was not a feature

The same job's information lives in three places that do not talk to each other:

- **scope of work** — in a Word document
- **money** — in QuickBooks
- **property details** — on paper, in the truck

Nothing reconciles. The gate code is on a sheet in the cab, the price is in an invoice nobody
in the field can see, and what was actually agreed to is in a document written weeks earlier
and never opened again. Every stage retypes the previous one, which means every stage can
disagree with it.

The fix is not an integration between three systems. It is **one durable record per property**
carrying scope, access details, service history, and money in a single thread — quote →
scheduled work → completed work → invoice — where each stage **inherits** from the last rather
than being retyped.

That reframing is what made the rest of the design tractable. It also made one thing
non-negotiable: whatever the record captures, it has to capture *once*, correctly, because
there is no second system to reconcile against.

---

## Seven requested features were one record

The owner asked for seven things:

equipment right-sizing · arrival and departure times · revenue per worker-hour · drive-time
analysis · dual-service bundling (lawn + landscape at one address, one trip) · account
keep/drop decisions · crew color-coding on the master list

Read as a feature list, that is seven screens and a year of work. Read carefully, it is **one
record**:

> who did what job, on what equipment, from when to when, for how much revenue.

Capture that well and all seven are **queries** over one dataset. Capture it badly and they are
seven half-features that do not reconcile — which is exactly the three-systems problem again,
rebuilt inside one app.

So the build order inverts the request. **Build the data to run the analysis, even though the
analysis ships later.** The profitability dashboards are the last slice, because they need a
season of accumulated data to be anything but noise. The columns they read exist from day one.

Two consequences fell out of that, and both are the kind of thing that is nearly free now and
a migration later:

**Cross-crew help is recorded per visit, not per property.** "Crew 1 finished early and helped
crew 2 at this address today" has to be expressible. On the property it would collapse into an
attribute and lose the time series — which is precisely the data that answers "did crew 1's
help make crew 2 faster over the season" and "is crew 1 finishing early because their route is
too light".

**Arrival timestamps and odometer readings carry `source: 'manual' | 'geofence'`.** Crews type
them today. Geofenced capture is a later phase writing to the **same columns** — so it is a new
writer, not a migration, and the two methods can be compared for accuracy afterwards.

### The status that makes the data honest

`skipped` is a first-class visit status, not an error path. Rain delays run two to four times a
month in mowing season, with an enumerated reason (`rain`, `snow_below_trigger`,
`equipment_failure`, `gate_locked_no_access`, `unsafe_conditions`, `customer_request`), a
billability flag, and a reschedule link.

This is a data-integrity feature disguised as a UI state. **A system without an honest
`skipped` gets lied to** — a crew will mark a rained-out mow `complete` to avoid friction, and
that single lie corrupts every costing number downstream. The enum rather than free text exists
because "how many mows did rain cost us in July" is a report the operator actually runs, and
free text cannot be grouped.

The same instinct drove recurrence: **recurring agreements generate individual, individually
mutable visits.** A computed recurrence rule has nothing to edit, and the first rain day turns
it into a parallel override table — the same rows, plus a join and two code paths for "what is
happening Tuesday". (ADR-0006.)

---

## The portability budget: a constraint with a dollar figure

Two facts about the free tier decide the architecture:

- **Vercel's Hobby tier forbids commercial use.** Phase 2 is a real business.
- **Free Postgres tiers pause on inactivity.** A crew tapping "complete" at 6am does not wait
  for a cold database.

So the move off the free tier is not aspirational, it is **dated**. The only open question is
whether it is a config change or a rewrite — and a project that adopts platform primitives
freely for a year discovers the answer is "rewrite" at exactly the moment it starts mattering.

Naming it up front, with numbers attached: **~$0/mo in phase 1** (Vercel Hobby + free Postgres
+ Cloudflare R2, plus a domain), **~$8/mo self-hosted in phase 2** (~$95/yr, a small VPS
running the Docker image).

Six rules, enforced on every commit: plain Postgres and a standard connection string ·
`output: 'standalone'` and a Dockerfile **maintained from day one** · no platform-only
primitives, standard Node runtime, cron as an authenticated route handler · self-hostable auth
as a library · every paid external service behind an interface we own · S3-compatible storage
only. Plus the rule that makes the other six real: **reject any dependency that cannot be
swapped without touching business logic.** (ADR-0011.)

What that costs, concretely — and it is worth being specific, because "we abstracted the
vendors" is easy to claim and rarely paid for:

- **Geocoding: US Census Geocoder.** Free, no key, public domain, and — decisively — no clause
  forbidding commercial use. Each property is geocoded **once at creation** and its coordinates
  cached in Postgres forever. Properties do not move, and per-request geocoding was the largest
  avoidable recurring cost in the system. (ADR-0007.)
- **Weather: NWS/NOAA.** The tempting choice was Open-Meteo — better API, better docs. Its free
  tier is **non-commercial only**, so it would work perfectly in phase 1 and become a licence
  violation the week phase 2 started. A dependency whose legality changes when the project
  succeeds is not a dependency, it is a deadline. (ADR-0008.)
- **Route order: a manually maintained `sort_order` integer, not a routing API.** Per-request
  routing APIs are the largest cost risk in this domain, and at ~150 stable, neighborhood
  clustered properties they buy little. The constraints that actually decide sequence are ones
  no optimizer can see: the commercial lot that must be mowed before it fills at 9am, the
  homeowner who works nights, school recess, gate hours, ending near the shop. Paying per
  request for a first draft the foreman then reorders is the worst of both. Drive-time analysis
  comes from **measured** arrival and departure timestamps instead — better data than an API's
  model, and already being captured for costing. (ADR-0009.)
- **S3: Signature V4 by hand, ~60 lines,** rather than `@aws-sdk/client-s3` — 15MB and dozens
  of transitive packages in a standalone Docker image, for four operations against an algorithm
  frozen since 2012. It makes the portability claim literal: there is no vendor SDK to swap,
  only an endpoint and a credential pair. With a written exit condition — if this ever needs
  multipart or resumable upload, take the SDK.

This is also the one place YAGNI is deliberately overruled, and knowing *why* matters: four
adapter interfaces with one implementation each is normally premature abstraction. They are
justified by a **known, dated** second implementation, which is the specific condition under
which an abstraction earns its keep. Anything without that justification still gets cut.

---

## Two bugs worth reading about

### Money: a green test suite certifying a 10,000x under-bill

Money in this system is **integer microdollars in a `bigint`** — not cents. Per-square-foot
mowing and fertilization rates run around **$0.0035/sq ft**, which in cents is 0.35 and rounds
to 0 or 1: a 3x pricing error on an 8,000 sq ft lawn, or a rate that renders as "$0.00" and
reads to the operator as "it never saved". Job costing also divides constantly — per hour, per
square foot, per mile, per crew — and rounding before dividing compounds across a season. Six
decimal places means rounding happens **once**, at the invoice boundary. `bigint` because int4
overflows at **$2,147.48** in micros, and because native `bigint` makes a fractional amount a
*type error* rather than a wrong invoice. (ADR-0005.)

Then the actual bug. `allocateMicros` — the function that splits a total across line items so
the parts sum exactly to the whole — converted to cents internally and **returned cents from a
signature that said micros**. A $500 job split three ways returned `16_667n` per line. Stored
in a micros column, that renders as **$0.05 on a $500 invoice.**

The part that matters: **its own unit tests asserted the cents values as correct.** The suite
was green while certifying the bug. No amount of CI would have caught it, because the test
encoded the wrong unit as the specification. It took a review pass reading the signature
against the assertions.

The generalizable lesson is not "be careful with units". It is that **a test encoding a wrong
unit is worse than no test**, because it converts a bug into a certified behavior — and that
the only thing that finds it is someone checking the test against the contract rather than
against the implementation. Fixed by splitting the operation in two: `allocateMicros` (micros
in, micros out) and `allocateCents` (for an invoice that must reconcile in whole pennies), over
a shared unit-agnostic largest-remainder split.

### Time: the office seeing tomorrow's route after 8pm

`new Date().toISOString().slice(0, 10)` returns the **UTC** date. From 8pm Eastern onward, it
returns tomorrow.

`businessLocalDate()` had been duplicated — the auth guard had one implementation, and the query
layer had grown a UTC variant. They disagreed for four hours every evening. An office user
reviewing the day's work was shown **tomorrow's route**, and the crew-scope authorization check
evaluated "today's assigned visits" against a different day than the query that fetched them.
During a 1am snow event it is worse: UTC is already the next date, so the entire overnight push
lands on the wrong day.

The rule now: timestamps are `timestamptz` stored UTC, rendered in the **business** timezone —
not the viewer's — through `src/lib/datetime.ts` and nowhere else. Rendering in the viewer's
zone would put a 4am snow push on the wrong calendar day for anyone travelling, and would make
a server-rendered route sheet disagree with itself after hydration. (ADR-0010.)

---

---

## The review loop found bugs in its own bug fixes. Twice.

This is the part I would actually want to talk about in an interview, because it is not a
story about being clever.

An adversarial review agent — read-only, and explicitly not allowed to fix what it finds —
ran three passes over the same code.

- **Pass 1 found 4 severe bugs**, including the two above.
- **Pass 2 found 5 defects introduced by pass 1's fixes.**
- **Pass 3 found 3 more, in pass 2's fixes.**

The clearest example runs through all three. Crew members must not see money, so a
`isRestrictedFinancialField(name)` rule decides which columns get stripped before a payload
reaches a tablet.

1. **The original was a substring match** — `/(revenue|price|cost|total|…)/i` against the raw
   field name. It matched `totalStops`, the crew screen's "Stop 3 of 11" counter. The
   redaction would have deleted the stop count, and the tripwire that asserts no money
   escaped would have thrown on every render.
2. **The fix segmented the identifier** (`totalStops` → `[total, stops]`) and added `rate` to
   the money vocabulary. That claimed `applicationRate` — lbs of salt per 1,000 sq ft, a
   number that belongs *on* the crew screen, next to "apply material". Same bug class, worse
   consequence: a blanked route mid-storm.
3. **The next fix required a "money qualifier" beside `rate`** — per hour, per push, per sq
   ft. It was wrong in *both* directions at once. It still claimed
   `applicationRatePerSqFt`, because the qualifier only had to appear somewhere in the name.
   And it let `mowingRate`, `weeklyRate` and `plowRate` through, because **a whitelist of
   qualifiers cannot be completed, and an incomplete whitelist fails open.**

Patching the list a third time would have been the same mistake a third time. So the third
fix was to **stop guessing**: no name rule separates "$/hour" from "inches/hour", because
both are genuinely rates and the unit is not in the identifier. The heuristic now declines to
judge ambiguous head nouns — `rate`, `amount` — and keeps only the rule that is actually
durable: *every money column in this schema carries its unit* (`perSqFtRateMicros`,
`hourlyRateMicros`), so a suffix match catches them with no vocabulary at all. Unit-less
money names go in an explicit list, which is the design rather than a workaround. (ADR-0013.)

Two things generalise from this.

**A fix deserves more suspicion than the original.** It was written by someone who had just
convinced themselves they understood the problem, and that confidence is exactly what stops
them re-testing the edges. Pass 1's fixes were reviewed less carefully than the code they
replaced, which is precisely backwards.

**"False positives fail safe" is a claim about the field, not about the filter.** Over-
redacting is harmless only when the field is unused. A false positive on a *required* crew
field breaks the screen — so for this rule, being wrong in the "too strict" direction is not
the safe direction, and a heuristic that cannot tell which direction it is wrong in should
decline to answer.

Both fixes are mutation-verified: restoring `rate` to the vocabulary fails 9 tests, and
restoring `amount` fails 1. A rule this easy to get wrong needs tests that fail when someone
re-adds the wrong word, not just tests that pass today.

---

## A feature can be green in CI and invisible to a human

Slice 2's headline is that non-payment blocks work in the field. It was built, tested, and
reviewed. Every assertion passed. It was also **unreachable by anyone clicking through the app.**

The suspended customer existed in the seed. His only visit was `canceled` and dated two months
before the seeded "today" — so on the route screen, where the hold is supposed to appear, there was
no stop to render it on. The seed's own comment said that customer row was what made the block
demoable. It did not. Nothing caught this, and nothing *could* have: the unit tests exercised the
hold rule directly with a suspended customer and a scheduled visit, which is the correct way to
test a rule, and the e2e tests visited a route that legitimately contained no suspended stop. Both
layers were right about what they asserted. Neither asserted the thing that mattered, which was
that a human signing in as the crew would see it.

The fix was one seeded row: a `scheduled` visit at 86 Wrenfield Ct, on Crew A's live route. Which
stop it goes on turned out to be a design decision rather than a data one — the case worth showing
is a crew **arriving** at an address they must not work, not the office having already dealt with
it. A canceled visit is the aftermath; the scheduled one is the moment the software earns its keep.

Two things generalise, and the second is the one I actually care about.

**A demo dataset is part of the feature, not scaffolding around it.** A rule that keys off a status
needs a row in the state that triggers it, *on the screen where it fires, on the current day*.
Otherwise the feature ships as an assertion about code rather than a thing anyone can be shown.

**For a portfolio piece, unreachable and unbuilt are the same outcome.** This is the sharper version
of the money-unit bug earlier in this document. There, a green suite certified wrong behavior; here,
a green suite certified behavior nobody could reach. In both cases the tests were not lying — they
were answering a narrower question than the one being asked of them, and the gap between those two
questions is invisible from inside the suite. The only thing that closes it is opening the app and
looking, which is why the verification pass for this slice was a human signing in as a crew member
rather than a report of passing tests.

## Two things I would have done differently

**The money module should have been microdollars from the first commit.** The standards
document said "integer cents", cents got implemented, and the sub-cent requirement surfaced
while modelling job costing. The migration was cheap only because it happened in week one. The
lesson is domain-specific and cheap to learn: **ask what the smallest real unit rate is before
choosing a money representation**, not after.

**I should have written the auth schema against the installed library, not its
documentation.** `src/db/schema/auth.ts` was written from a reading of Better Auth's core
model *before* `better-auth` was installed, and a migration created those tables. When the
time came to wire it, the installed library expected a different shape — boolean
`emailVerified` where we had a timestamp, a raw session `token` where we had a hash, an
`issuer` column we did not have at all. Its Drizzle adapter throws on any missing field, so
the first sign-in would have failed hard.

Finding it cost one command: running `getAuthTables()` against the installed package instead
of trusting the docs. That command should have been the *first* thing done, before a single
column was written. The upside is that going and looking surfaced a real bug in our own
design — `verifications.value_hash` was hashing a user id rather than the reset token, so the
one secret that genuinely needed hashing was stored in plaintext while a useless hash sat
beside it. (ADR-0012.)

**The stubbed session provider should have shipped with a sign-in page.**
`denyAllSessionProvider` returns `null`, so every guard denies. That choice is right and I
would make it again: a stub returning a fabricated office session would make every Server
Action *look* authorized in development and would ship that way. But nothing in the ticket
set named a route to sign in *on* — the work fell between two tickets and stayed invisible
until an audit asked for it (now TURF-021). A deny-all stub with no path out of it is a
demo that can only show its own locked door.

---

## Where it stands

Honest version: **Slice 1's foundation is sound and Slice 1 is not done.**

Built and verified: schema for customers, properties, divisions, visits, photos and auth, across
three migrations with no drift; visit status transitions, money, and date/time as framework-free
domain logic under **790 passing unit tests** across 21 files, with **37 e2e passing** (19 skipped);
the role model, permissions, guards and route policy written and tested; office property record,
office master address list and field route screens reading real queries; geocoder, storage and
notifier adapters built; and a demo dataset (70 visits, 16 properties, 10 customers) that is
idempotent and shaped so every screen state is reachable.

Since then, four things closed: authentication is wired on Better Auth with a real `/sign-in`
(TURF-021), crew Complete/Skip persists through a durable offline outbox that survives a reload
(TURF-013), `/` is a landing page rather than the framework's scaffold placeholder and is now
actually reachable while signed out (TURF-024), and Slice 2 landed the suspended-account field
block and the master address list.

Not built: the app has **five** routes — `/`, `/sign-in`, `/today`, `/properties`,
`/properties/[id]`. There is no customer list, no property create/edit, no photo upload pipeline,
and no service worker, so a crew who force-closes the app in a dead zone cannot reopen it.
`createVisit` is written and validated with **zero callers**. There is no *signed-in* office
landing page, so `ROLE_HOME` sends an office user to a crew screen — a knowing compromise recorded
in the code, not an oversight. **Slice 2's equipment tables have no readers at all:** the schema,
migration and seed rows are correct and nothing in the app queries them, so the equipment
right-sizing insight is reachable only by typing SQL (TURF-032, TURF-033).

**Nothing is deployed.** Every claim above is verified locally against real Postgres.

That gap is itself a finding. The third review pass asked "is the remaining work correctly
captured by tickets?" and the answer was no — five things were unbuilt *and* unticketed. They
are now TURF-021, TURF-022 and TURF-023. A roadmap that quietly overstates what shipped is the
same failure as a green test suite certifying a bug: the record stops matching reality, and
nothing forces it back.

Deliberate non-goals, permanently: no multi-tenancy, no billing or subscription system, no
white-labeling. It is not for sale. It is one operation's software that happens to be built
well enough to show someone.

**Worth reading next:** `docs/decisions/` — fourteen ADRs, each with a Rejected section. They
are the highest-signal thing in the repository, because code shows what was built and an ADR
shows what was considered and declined.
