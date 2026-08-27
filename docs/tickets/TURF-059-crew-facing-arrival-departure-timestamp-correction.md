# TURF-059: crew-facing arrival/departure timestamp correction

Slice: 4 — Manual trip and arrival logging
Status: **done** — shipped end to end 2026-08-26. `src/components/field/timestamp-correction.tsx`
plus the `correctVisitTimestamps` action, with all four fields required together so the span
re-validates against `visits_labor_hours_reconcile`. Status corrected 2026-08-27.
Size: S

## Why

Crews tap Complete at 2:28pm but arrived at 1:30. `completeVisit` records the tap instant as departure, and as arrival too when they skipped Start. So the visit shows minutes of work where the foreman knows it was an hour, and every revenue-per-hour figure in Slice 6 divides by a number the crew could have given accurately but was never asked for.

This is the difference between "this property looks unprofitable, drop it" and "the crew legitimately worked here for an hour". The data to fix it is in the foreman's head at 2:28pm and gone by the next morning, so capturing it has to be part of completion, not a separate after-action step.

## What the schema already has

**The arrival/departure/source columns already exist.** `visits.arrival_at` / `arrival_source` / `departure_at` / `departure_source` landed in migration 0002 (lines 145-148), a `timestamp_source` enum `['manual','geofence']` exists (line 46), check constraints pair each timestamp with its source (360-367), `visits_arrival_before_departure` exists (356), `visits_labor_hours_reconcile` exists (~377), and `completeVisit` already writes both with `source: 'manual'`, falling back to the tap instant when arrival is absent.

The roadmap's claim that "the schema is identical whether a human or a geofence writes it" is a Slice 1 FACT, not a Slice 4 deliverable. The schema work is DONE. The roadmap text is stale on this and needs a note.

## The UX — from field-scout

**Quick-pick time deltas, not a `datetime-local` input.** A crew is answering "how long ago did we get here", not "what ISO timestamp was it". Memory works in deltas; exact timestamps are false precision.

Presets in 15-minute steps: 15 min / 30 min / 45 min / 1 hr / 90 min / 2 hr, plus one "Other" escape hatch that opens a native picker only when tapped. 64px touch targets, matching the crew-size stepper — which exists precisely because typing with wet gloves does not happen. Crews already round to the nearest 5-15 minutes, so finer control is false precision and a friction tax.

**Runner-up was a slider.** Rejected because 15-min detents across 2 hours give ~37px per detent (under the 48px accessibility floor) and it needs press-hold-drag rather than tap.

**Placement:** Inline disclosure above the Complete button, **PRE-EXPANDED when `arrivalAtIso` is null** (they never tapped Start, so correction is the only route to a real span), collapsed to an "Adjust times" link otherwise.

**It is offered at COMPLETION, retrospectively — not as an arrival tap.** This is the crux. Crews assess a site before working: locked gate, loose dog, sprinkler running. "Arrived" before "we can work" is either a lie or a skipped tap. The arrival time is a memory at 2:28pm, not an observation at 1:30.

**Departure defaults to "now" and is rarely corrected** — the crew is at the truck tapping Complete when the form opens. Arrival is what matters.

**MUST NOT become a mandatory gate.** The most-likely failure mode named by field-scout: if Complete opens a required "when did you arrive?" sheet, crews tap the first preset at every stop to clear it, making every arrival a lie by 15 minutes — the feature becomes the data-quality problem it was built to fix. Optional amendment with the one-tap path preserved.

## The architecture — from blueprint

**A NEW action `correctVisitTimestamps`, NOT a change to `completeVisit`.** `completeVisit` is a status transition and `LEGAL_TRANSITIONS.complete = []` with `isTerminalStatus` rejecting first (`src/domain/visits/status.ts:48-51`), so correcting a completed visit is currently unexpressible. Routing it through `completeVisit` would mean weakening the terminal-state guard for every caller — and that guard is what stops a stale offline tablet re-closing a visit and overwriting its job-costing numbers. 

**Name this as the expensive-to-undo mistake.** Architectural decisions that look cheap in implementation carry decade-long consequences when they weaken a guard. The terminal-state rule is load-bearing for offline correctness.

**THE BIGGEST TRAP, and the acceptance criteria must close it:** The correction contract must accept `arrivalAt`, `departureAt`, `laborHours` AND `crewSize` together, never the timestamps alone. 

Why: `labor_hours` was validated against the OLD span. Narrowing a span flips a passing row into a `visits_labor_hours_reconcile` violation — an opaque 500 for a crew at the end of a long day — while WIDENING it throws nothing and silently leaves a labor figure that no longer reconciles with its own timestamps. That is exactly the unauditable number TURF-020 was written to eliminate, reintroduced through the door built to fix it.

Extract `validateVisitSpan({arrivalAt, departureAt, laborHours, crewSize})` from `resolveCompletion` (~lines 233-268 of `src/actions/visits.ts`) and have BOTH paths call it. `SPAN_GRACE_HOURS` must stay a single source — a second inline copy makes three places that must agree (schema constraint, completion, correction).

**A live validation defect to fix while here:** A FUTURE timestamp is not rejected anywhere. `visits.schema.ts`'s `instant` transform checks ISO shape, calendar validity, leap seconds and offset range — nothing else. `2031-08-26T14:00:00Z` stores clean, and so does 1926. Harmless when the value came from `new Date()` on the tablet; a live defect once a human types it, and it lands in snow liability records and every Slice 6 span. Bound the instant to a window: a few hours ahead of server now for tablet clock skew, and a bounded past (one year back should cover all retroactive entry).

**Permission:** `visit:write:field_progress` already covers "arrival + departure" per its own comment in `src/lib/auth/roles.ts:44` — **no new permission.**

**Offline:** Fully covered by the existing outbox. A corrected time is just a different value in fields `completeVisit` payloads already carry. No new queue action needed.

**Audit:** `visit_status_events` cannot hold this (its `no_self_transition` CHECK forbids complete→complete). Accept `updated_at` only for phase 1 and SAY SO — but flag that snow timestamps are liability evidence, so if the owner ever wants "what did this say before", that is the moment to build a corrections table, and it cannot be reconstructed retroactively. A note in the ADR and in the ticket is enough for now.

## Acceptance criteria

- [ ] A completed visit's arrival and departure timestamps can be corrected from the crew screen
- [ ] The correction form accepts `arrivalAt`, `departureAt`, `laborHours`, and `crewSize` together; updating timestamps alone is rejected in validation before it reaches the database
- [ ] `validateVisitSpan` is extracted and called by BOTH `completeVisit` (or its internal `resolveCompletion`) AND the new `correctVisitTimestamps` action
- [ ] Future timestamps are rejected (bound to a few hours ahead of server now), and implausibly old timestamps are rejected (bound to one year in the past)
- [ ] Correction preserves the `source: 'manual'` on both timestamps — does not introduce a `'corrected'` source value
- [ ] The form is **pre-expanded when arrival is absent** (they never tapped Start), collapsed to a link otherwise
- [ ] Quick-pick deltas in 15-minute steps (15/30/45/60/90/120 min), 64px touch targets, plus an "Other" option revealing a native time picker
- [ ] Departure defaults to "now" and is editable; arrival has no default and must be set when the form is opened
- [ ] Tapping Complete with the correction form untouched completes the visit with the current tap instant, exactly as it does today — correction is optional, never required
- [ ] The action requires `visit:write:field_progress` (the same permission `completeVisit` requires) — no new permission
- [ ] Integration test: correcting a span and crew size together passes `visits_labor_hours_reconcile`; correcting timestamps alone without adjusting labor hours fails when the new span makes the hours implausible
- [ ] Offline: correction values queued in the outbox and replayed on reconnect

## Explicitly out of scope

Geofenced arrival/departure capture, corrections audit table, corrections history on the visit record, office-facing correction (this is crew-only), Start-timestamp correction (Start is an instant observation; Complete is retrospective, so the two have different accuracy stories), and any third `source` value like `'corrected'` or `'adjusted'`.

Also out: making correction mandatory, gating completion on timestamp accuracy, or any validation stricter than "not in the future, not more than a year old". Over-validation trains crews to lie.

## Notes

The term "correction" was chosen over "adjustment" deliberately: it names what is happening (fixing a wrong instant) without implying the feature is for fine-tuning. This is for the case where the crew genuinely knows they arrived at 1:30 and the system defaulted to 2:28.

**On the validation defect:** The future-timestamp case is invisible until this feature ships, because `completeVisit` sources arrival from `new Date()` when absent. Once a crew can TYPE a timestamp, the validator must bound it. Fixing this defect in the same ticket that introduces the input is correct sequencing — the defect and the input have the same cause.

**On audit:** Snow timestamps are slip-and-fall defence, and "when did the record say X" is a discovery question this system currently cannot answer. `updated_at` will show that it changed; a corrections table (with `old_value`, `new_value`, `corrected_by`, `corrected_at`) would show what it said before. That table can be added retroactively for future corrections, but it cannot reconstruct the past. Flagged here so the decision is recorded, not silently deferred.

Related: TURF-020 (made `labor_hours` auditable and is why the labor-hours trap above is load-bearing), TURF-060 (odometer, also Slice 4 manual logging), Slice 6 revenue-per-hour dashboards (the consumers of accurate timestamps).
