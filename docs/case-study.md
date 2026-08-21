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

## Two things I would have done differently

**The money module should have been microdollars from the first commit.** The standards
document said "integer cents", cents got implemented, and the sub-cent requirement surfaced
while modelling job costing. The migration was cheap only because it happened in week one. The
lesson is domain-specific and cheap to learn: **ask what the smallest real unit rate is before
choosing a money representation**, not after.

**The stubbed session provider should have shipped with the seed script.** Authentication is
not wired yet — `denyAllSessionProvider` returns `null`, so every guard denies. That choice is
right and I would make it again: a stub returning a fabricated office session would make every
Server Action *look* authorized in development and would ship that way. But it means the demo
currently renders its (designed, tested) signed-out state, and 24 of 32 end-to-end tests are
`test.fixme`'d — each naming its exact unblocking condition rather than being made green
dishonestly. Landing the deny-all stub and the seed data in the same slice would have avoided
a period where the honest state of the app is worse than its actual state.

---

## Where it stands

Slice 1 — property record and visit tracking — has landed. Schema for customers, properties,
divisions, visits and photos; visit status transitions, money, and date/time as framework-free
domain logic under **568 passing unit tests**; the role model, permissions and guards written
and tested; office property record and field route screens wired to real queries; geocoder,
storage and notifier adapters built. Authentication wiring and seed data are next
(`docs/roadmap.md`).

Deliberate non-goals, permanently: no multi-tenancy, no billing or subscription system, no
white-labeling. It is not for sale. It is one operation's software that happens to be built
well enough to show someone.

**Worth reading next:** `docs/decisions/` — eleven ADRs, each with a Rejected section. They are
the highest-signal thing in the repository, because code shows what was built and an ADR shows
what was considered and declined.
