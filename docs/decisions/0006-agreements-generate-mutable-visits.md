# ADR-0006: Recurring agreements generate individually-mutable visits

Date: 2026-08-21
Status: Accepted

## Context

Most work in this trade is recurring: weekly or biweekly mowing under a seasonal agreement,
seasonal snow contracts. The obvious model is a recurrence rule on the agreement, with the
schedule computed on read — no rows per occurrence.

That model breaks on the first rain day. Real weeks look like this:

- It rains Tuesday. Tuesday's mow is **skipped**, not billed, and rescheduled to Thursday.
- A customer asks to skip one cut while they are away.
- Two properties get **doubled up** on one trip because a crew finished early.
- One visit was done by crew 2 with crew 1 helping for 40 minutes.
- Snow accumulation came in below the contract's trigger depth, so no billable event exists
  even though a truck went out.

Every one of those is an edit to **one occurrence**. A computed schedule has nothing to edit,
so exceptions have to be stored as a parallel override table — which is the same rows, worse.

The deeper reason is job costing. `docs/roadmap.md` names one record as the spine of seven
requested features: *who did what job, on what equipment, from when to when, for how much
revenue*. That record attaches to an occurrence. A recurrence rule has no occurrence to
attach it to.

## Decision

**An agreement is the contract. A visit is one occurrence, and it is a real row.** Recurring
agreements generate individual visits ahead of time; each visit is independently mutable
without corrupting the agreement.

The agreement holds terms: service type, frequency, active date range, seasonal pricing, snow
contract type (per-push / per-inch / seasonal flat / hourly). The visit holds what actually
happened.

Slice 1 ships the visit side, with `visits.agreement_id` **nullable and unconstrained** —
there is no `agreements` table to point at yet, and every row is null today. It stays nullable
permanently, because **one-off work genuinely has no agreement**: cleanups, landscape
installs, special projects. Recurrence therefore lands as an additive change, not a
restructure. The index on it is partial (`where agreement_id is not null`) for that reason.

A visit's status lifecycle is the mutability contract (`docs/domain-rules.md` §1):

```
scheduled → in_progress → complete
scheduled → skipped
scheduled → canceled
in_progress → complete
in_progress → canceled
```

`complete`, `skipped`, and `canceled` are terminal and immutable. `skipped → scheduled` is
illegal — you generate a new visit instead, which keeps the rain day in the record rather
than erasing it.

**`skipped` is a first-class status, not an error path.** Rain delays run 2–4 times a month
in mowing season. A system without an honest `skipped` gets lied to: crews will mark a
rained-out mow `complete` to avoid friction, and that corrupts every job-costing number
downstream. Skipping captures an enumerated reason (`rain`, `snow_below_trigger`,
`equipment_failure`, `customer_request`, `gate_locked_no_access`, `unsafe_conditions`), a
billability flag, and an optional reschedule link. The reason is an enum and not free text
because "how many mows did rain cost us in July" is a report the operator actually runs, and
free text cannot be grouped.

**Cross-crew help is recorded per visit, not per property.** "Crew 1 finished early and
helped crew 2 at this address today" must be expressible. On the property it would lose the
time series that answers "did crew 1's help make crew 2 more efficient over the season" and
"is crew 1 finishing early because their route is too light".

Status transitions are logged to an append-only side table rather than columns on `visits`: a
visit has one current status but an unbounded number of transitions, and "who marked this
complete" is the first question asked when a costing number looks wrong.

## Consequences

- Row count is bounded and unremarkable: roughly 150 properties × weekly visits over a
  season. Nothing here justifies avoiding rows.
- Visits must be **generated**, which means a generation horizon and a job to extend it. Not
  built yet.
- Editing an agreement mid-season raises a real question — which already-generated visits
  inherit the change? — that a computed schedule would have answered implicitly. That
  question has to be answered explicitly when agreements ship, and answering it explicitly
  is correct: silently rewriting a completed visit's price is worse.
- The job-costing spine has somewhere to live from day one, before agreements exist.
- Slice 1 is fully useful without recurrence: one-off jobs and manually created visits work
  today.

## Rejected

- **A recurrence rule computed on read** — nothing to edit, so every real-world exception
  becomes an override table.
- **Materializing occurrences only when touched** — two sources of truth for "is there a
  visit on Tuesday", and the costing record still has no home until someone touches it.
- **An `exceptions` table beside a rule** — the same rows as visits, with a join and two
  code paths for "what is happening Tuesday".
- **Cross-crew help on the property** — loses the per-day time series that makes the crew
  efficiency question answerable.
