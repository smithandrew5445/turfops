# TURF-067: three places the copy promises a feature that does not exist

**Status:** done — 2026-10-02
**Size:** XS
**Filed:** 2026-08-28
**Depends on:** None (but see TURF-068 — fixing that one discharges the third item here)

## Problem

Three pieces of user-facing or developer-facing prose describe capabilities that are **not built**.
Each was true as an intention when written and none has been revised since.

### 1. "Recurring service belongs on an agreement instead, which generates its own visits"

`src/app/(office)/properties/[id]/visits/new/page.tsx:104-105`.

**There is no `agreements` table.** `visits.agreement_id` exists as a nullable, unconstrained seam
with no referenced table (`src/db/schema/visits.ts:82-87`: "recurrence is not in Slice 1, so there
is no `agreements` table to point at yet. Every row is null"), and `createVisit` leaves it null
(`src/actions/visits.ts:855-856`).

So the sentence tells an operator to go do something there is no way to do, on the screen where they
came to do the thing it is steering them away from. Worse, it is phrased in the present indicative
— "which generates its own visits" — not as a plan.

### 2. "No agreement on this property — visits here are one-offs"

`src/app/(office)/properties/[id]/page.tsx:70-74`, reached because
`getPropertyRecord` hardcodes `agreements: []` (`src/db/queries/properties.ts:376-379`).

This one is subtler and arguably worse than a dead link, because **it reads as data**. An operator
looking at a property that is in fact mown every week sees a definitive statement that it has no
agreement and its visits are one-offs. The empty state is honest about the array being empty and
dishonest about what that means: the array is empty for every property in the database, always, by
construction.

`customer-properties-panel.tsx:111` handles the same absence correctly — it says *"there is no
agreements table in the database yet, so a cadence badge cannot be shown"* — so the right pattern
already exists in the codebase, one screen over.

### 3. "manual route sequencing (ADR-0009) is set on the route sheet where the whole day's order is
visible"

`src/actions/properties.ts:131-134`.

**The route sheet does not exist.** Exhaustive grep: `properties.route_sort_order` is written
**only** by `src/db/seed/data.ts` (:296, :618 and the literal table at :324-582). No Server Action,
no form, no route anywhere writes it. `createProperty` deliberately leaves the column default of 0
and `src/actions/properties.test.ts:313` pins that with
`expect(lastWrite()).not.toHaveProperty('routeSortOrder')`.

This is a comment rather than UI copy, so it misleads the next contributor rather than the operator
— which is why it is third. But it is the load-bearing one: it is the justification for *not*
writing the column, and it justifies the omission by deferring to a screen that was never built. The
consequence is real and currently invisible: **every office-created property sorts at position 0
within its division**, tie-broken alphabetically by `address_line1`, so a new property lands at the
front of the route rather than "at a place nobody chose."

## Why this is one ticket and not three

Same defect class, same root cause, same fix shape: prose written against an intended design that the
build order then deferred. Splitting them would spread a five-minute edit across three tickets and
lose the pattern, which is the part worth recording — **the roadmap moved and the copy did not.**

It is also the same class as **TURF-066** (a link that goes nowhere) and the `/equipment`
unreachable-slice defect: the app asserting something about itself that is not so. TURF-066's
reasoning applies verbatim — a screen that lies about a small thing is not trusted about a large one.

## Why no test caught it

Nothing can. There is no assertion that connects a sentence to the capability it describes, and
inventing one in general is not tractable. What IS tractable, and worth doing here, is the specific
inverse: **a test that fails when the `agreements` table arrives**, so the copy gets revisited at the
moment it becomes revisable rather than staying wrong in the other direction. See the AC below.

## What to do

1. **`visits/new` copy** — drop the second sentence, or rewrite it in the future tense and stop
   directing the operator anywhere. A one-off booking form does not need to explain recurrence to
   justify itself. Suggested: *"A one-off at {address} — a fallen branch, an extra mow the customer
   asked for. Recurring service is not set up yet, so every visit is booked here for now."*
2. **`AgreementBadges` empty state** — say what `customer-properties-panel.tsx:111` says: the
   absence is a missing FEATURE, not a fact about this property. Suggested: *"Recurring agreements
   are not built yet, so nothing here says how often this property is served — check the visit
   history below."*
3. **`createProperty` comment** — keep the decision (do not guess a route position from a create
   form) and delete the appeal to a screen that does not exist. State the real current consequence:
   a new property sorts at 0 within its division until someone sequences it, and that there is
   currently nowhere to do so. **TURF-068 builds that screen; if it lands first, this item becomes
   a one-line pointer to it instead.**

## Acceptance criteria

- [x] No user-facing string describes agreements in the present indicative
- [x] The `AgreementBadges` empty state attributes the absence to the missing feature, not to the
      property
- [x] The `createProperty` comment states what is true today, including the position-0 consequence
- [x] A test that FAILS when an `agreements` table appears in the schema — the tripwire that forces
      all three strings to be revisited when the feature that makes them true actually lands. Same
      pattern as `seeded-ids.test.ts` requiring every table to be listed or explicitly exempt
- [x] `src/app/(public)/page.tsx` stats re-checked — it must not claim recurring agreements either

## Resolution

The tripwire is `src/db/schema/agreements-copy-tripwire.test.ts`, and it lists every string to
rewrite when it fires. The landing page was checked: it already says agreements are not built.
TURF-068 had landed, so item 3 points at `/board`'s per-day reorder and says plainly that the
standing route order still has no editor.

## Notes

- Found 2026-08-28 while answering "how does the office schedule stops for today in the demo?" — a
  question about behaviour, answered by reading the source rather than the copy, which is the only
  reason the gap between the two was visible.
- **The sweep is complete for agreements.** Every reference in `src/` was checked:
  `customer-list-view-model.ts:236`, `customer-properties-panel.tsx:111,131`,
  `property-form.tsx:46` and `properties.ts:376` all describe the absence correctly or are internal
  comments. Only the two strings above are wrong, so this is not a sample of a larger problem.
- The third item is genuinely a comment, not copy. It is included because it is the one whose
  wrongness has a behavioural consequence rather than only a credibility one.
