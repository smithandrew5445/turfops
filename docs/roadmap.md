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

### Status as of 2026-08-21: sound, not done

The spine is right. It is not finished, and the difference is checkable rather than a
judgement call. **Every `TURF-001..012` ticket still reads `Status: todo`** — none of them is
complete end to end.

**Shipped and verified**

- All Slice 1 tables in one migration, `drizzle/0000_slice1_core_schema.sql`, with
  `drizzle-kit check` reporting no drift.
- Visit status transitions, money (microdollars), date/time and `Result` as framework-free
  domain logic. 747 unit tests in 20 files.
- Role model, permissions, guards, route policy, crew field-level money redaction — written
  and tested (ADR-0013).
- Four routes: `/` (landing), `/sign-in`, `/today`, `/properties/[id]`. Both app screens read
  real queries. `/` is a real landing page as of TURF-024 — it was the Next scaffold
  placeholder until then, which meant the first unauthenticated screen said nothing about an
  app that works.
- Geocoder, file store and notifier adapters, each with a `fake.ts`.
- Demo dataset, `npm run db:seed` — 3 divisions, 10 customers, 16 properties, 70 visits, 184
  status events, 14 photos, 2 accounts. Idempotent, executed against real Postgres.
- 32 Playwright test declarations, of which **2 remain `test.fixme`** — both waiting on the
  office landing page that does not exist. The rest cover sign-in, the denied state, both
  screens on real data, and the offline queue. (Declarations, not runs: each executes in both
  the `office-desktop` and `field-mobile` projects.)

**Remaining before "Slice 1 is done" is true**

| Gap | Ticket |
|---|---|
| Better Auth schema change, then wiring — the current blocker | ADR-0012, TURF-011 |
| ~~No sign-in page exists anywhere in the app~~ — done: `/sign-in` on real Better Auth | TURF-021 |
| `/` is **not** in `PUBLIC_PREFIXES` (`src/lib/auth/route-policy.ts`), so the proxy redirects a signed-out visitor off the new landing page to `/sign-in?next=/`. The page renders correctly; it is unreachable until `/` is declared public | **TURF-024** |
| No photo upload path: no action, no route handler, no resize or compression | **TURF-022** |
| `createVisit` has zero callers; "Add job" is a dead end | TURF-023, TURF-008 |
| No `/customers` list or detail route, no customers query | TURF-023, TURF-009 |
| No property create/edit route — so the geocoder adapter has no caller | TURF-023, TURF-010 |
| Office crew-note editing does not persist | TURF-023, TURF-002 |
| ~~Crew Complete / Skip do not persist~~ — done (TURF-013): durable outbox, verified against live Postgres, survives a reload | TURF-013 |
| Note presets and the scope checklist persist but only as TEXT on `crew_note` — so presets are still not reportable, which is their whole justification | **TURF-025** |
| A permanently rejected write can be seen but not cleared; the outbox has no discard operation | **TURF-026** |
| No service worker — a crew who force-closes in a dead zone cannot reopen the app at all | **TURF-027** |
| High-stakes flags (`no_salt`, animal, gate code) are displayed but never acknowledged or recorded | **TURF-028** |
| No office landing page; `route-policy.ts` sends office users to a crew screen | TURF-023 |
| 2 of 32 e2e tests remain `test.fixme`, both blocked on the missing office landing page | TURF-023 |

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

## Slice 3 — Information section

Self-contained; good standalone win. A small CMS for shop processes and tutorials:
end-of-day shop lockdown, pre-work stretching, how to string the weed eater.
Categories, articles, images, video embeds. Offline-cached on the tablet. Reachable from
the tablet/mobile field app and the shop office.

## Slice 4 — Manual trip and arrival logging

**Decided: manual entry now; geofencing deferred to a later phase.**

Crews enter these by hand:
- arrived at property
- departed property
- odometer at day start, day end, and arrival back at the shop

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

- Revenue per hour by crew, property, equipment, and division — drive time included.
- **Account keep/drop analysis:** is a property worth servicing given a slower crew's
  time plus drive time? Should a different crew take it, or should it be dropped?
- **Dual-service optimization:** flag addresses where lawn and landscape work could be
  done in one trip, saving time and fuel. Needs reliable per-visit duration data first.
- **Equipment right-sizing:** does this crew do better with a smaller or larger mower?
  Requires the reassignment history from slice 2.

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

## Requires the customer portal (recorded in CLAUDE.md as future direction)

- Customer-uploaded photos of concerns — untrusted external upload, needs moderation, and
  is a *request* rather than a service record.
- Customer notifications — **email-first, push as a bonus, never push-only.**
