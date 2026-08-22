# TURF-040: ad hoc price escalators and modifiers, per job and per invoice line

Slice: pricing / invoicing — **no invoice table exists yet**, so this is a capture-the-requirement
ticket, not a ready-to-build one.
Status: todo — needs `green-thumb` on the trade vocabulary and `blueprint` on where it sits.
Size: L, and it decomposes. See "What could ship first".

Requested by the owner 2026-08-22: *"the ability to add ad hoc price escalators and modifiers on
specific jobs or even by item on the invoice."*

## Why this is not a small field

The obvious reading — "add a percentage box to the visit form" — produces a number nobody can
explain three months later. The requirement has two distinct levels and they behave differently:

1. **Per job** (a visit): "this one took two extra hours because the back gate was blocked", "fuel
   surcharge on the January routes", "storm premium".
2. **Per invoice line**: the same invoice may carry one line adjusted and three not, and the
   adjustment may apply to a line that is not a visit at all (a materials line, a trip charge).

A single field on `visits` covers (1) and cannot express (2). A single field on an invoice line
covers (2) and loses the job-costing link that makes (1) analysable.

## The rule that must not be broken

**ADR-0005: money is microdollars, and rounding happens ONCE at the invoice boundary.**

A percentage escalator is the exact operation that breaks this if done carelessly. `10.5%` of
`$247.33` is not representable, so:

- The **stored** modifier is the *input the operator gave* (a percentage, or a fixed amount), never
  a pre-multiplied result.
- The **derived** amount is computed at render/invoice time in microdollars and rounded once, at the
  invoice total, exactly as ADR-0005 requires.
- Storing the computed cents per line and summing them is how an invoice total stops matching the
  sum of its own lines by a penny — the classic version of this bug.

**ADR-0014 also bites here**: do not store a derived figure more precisely than its inputs justify.

## The history requirement — the part that is easy to get wrong

An escalator applied in January must **keep its January value forever**. The same trap
`materials_cost_micros` already documents (`src/db/schema/visits.ts`): *"Unit cost moves mid-season…
Freezing the cost per visit at write time is therefore CORRECT history. Never recompute past visits
from a current price."*

So a modifier is **not** a foreign key to a mutable "surcharge type" row whose rate can be edited.
Either the rate is copied onto the modifier at creation, or surcharge types are append-only. Copying
is simpler and matches what the schema already does elsewhere.

## Every modifier needs a REASON, and it is not optional

An unexplained `+15%` on an invoice is a customer dispute the operator cannot win — and in this
trade the person answering the phone is the owner, three weeks later, with no memory of it. A
free-text reason is the minimum; an enumerated *kind* plus free text is better, because "how much did
we bill in storm premiums this winter" is a question worth being able to answer and free text cannot
be grouped. (Same argument the skip-reason enum already won.)

## Open design questions — do not guess these

- **Order of operations.** If a job has a `+2 hours` labour modifier AND a `+10%` storm premium, does
  the percentage apply before or after? Compounding vs additive changes the number. This must be
  *stated*, not emergent from row order.
- **Discounts are the same feature with a negative sign** — but a negative modifier interacts with
  `visits_revenue_non_negative` and every other non-negative check. Decide whether discounts share
  this mechanism or are separate.
- **Does a per-job modifier flow onto the invoice automatically**, or is it proposed and confirmed?
  Automatic is fewer steps and means a crew-recorded fact silently changes what a customer is
  charged.
- **Who may create one?** This is money, so it is `visit:write:job_costing` territory at minimum —
  and per-worker profitability is office-only (CLAUDE.md), so a crew-visible escalator would leak
  pricing onto a screen that deliberately has none. **The crew screen must not gain a money field**
  — `FieldDay` has no field capable of holding a price and that is a type-level guarantee worth
  keeping.
- **Seasonal pricing already exists as a concept** (CLAUDE.md: "Agreements have active date ranges
  and seasonal pricing"). A modifier that duplicates seasonal pricing is a second way to express one
  thing. Reconcile before building.
- **Tax.** `customers.type` distinguishes `government` for sales-tax exemption. Whether a modifier is
  taxable is a real question and the answer is not obviously "same as the line".

## What could ship first

The smallest genuinely useful increment, if invoicing is still far off: **a per-visit adjustment with
a kind, an amount-or-percentage, and a reason**, office-only, visible on the property record's
activity thread. That is useful the day it ships — the owner can see why a job billed high — and it
is the same data an invoice line would later read.

Do **not** build the invoice-line half until an invoice table exists. Designing line modifiers
against a table that does not exist is how the wrong shape gets locked in.

## Blocked on / related

- **No invoice table exists.** `grep` for `invoice` in `src/db/schema/` returns only comments. The
  per-line half of this request has nothing to attach to yet.
- **TURF-016** (materials purchase reconciliation) owns the materials-cost side and shares the
  freeze-history-at-write-time rule.
- **ADR-0005** (microdollars, round once at the invoice boundary) constrains the arithmetic.
- **ADR-0014** (no stored number more precise than its inputs) constrains what may be persisted.
- `visits.revenue_micros` and `materials_billed_micros` are the fields a job-level modifier would
  adjust, and both carry non-negative check constraints.

## Notes

Recorded the day it was asked, deliberately unbuilt. The owner's phrasing — "even by item on the
invoice" — is the harder half and the one that needs a table we do not have.
