# TURF-017: Billable equipment hours are not modeled — hourly snow contracts cannot be defended

Slice: Blocks hourly snow contracts. Must land before the first hourly agreement is signed.
Status: todo
Size: M

## Why
CLAUDE.md lists four real snow contract types: per-push, per-inch, seasonal flat, and
**hourly**. `green-thumb` checked each against the columns a visit actually carries. Three bill
correctly. **Hourly does not.**

`labor_hours` is defined in this schema and in `docs/domain-rules.md` as
`(departure − arrival) × crew size`. That is a **cost** measure — man-hours.

Hourly snow work bills **equipment hours**. A plow truck at $145/hr for 3 hours is $435,
whether one person or two were in the cab.

These are two different numbers on the same visit, and **neither can be derived from the
other**. Nothing today records the second one.

## The failure this prevents
Two men take the truck to Westfield Commons during a 3-hour push. `labor_hours` records
**6.0** — correct, as cost. An invoice generated from it bills 6 hours at $145 = **$870** for a
job worth **$435**.

Worse is the defensible version. The office bills the right $435 by putting it straight in
`revenue_micros`. In April the property manager challenges the winter's invoices and asks what
hours were billed. The hours the invoice was justified by were never recorded — only the
man-hours, which say 6.0 and look like padding. Hourly commercial work is *exactly* the work
that gets challenged, and this is the one contract type whose paper trail we cannot produce.

## Acceptance criteria
- [ ] A visit records billable equipment hours separately from `labor_hours`, and the column
      comment states plainly that one is revenue and the other is cost
- [ ] `numeric`, not float; hours to two decimals, consistent with `labor_hours`
- [ ] Required on an hourly-contract visit and rejected as meaningless on a seasonal-flat one,
      enforced by a check constraint rather than by convention
- [ ] Which equipment the hours were billed for is identifiable — a plow truck and a skid steer
      do not bill at one rate
- [ ] `docs/domain-rules.md` states the distinction so no later agent re-derives billing from
      `labor_hours`
- [ ] Tests: a two-person 3-hour push bills 3 equipment hours and costs 6 labor hours, and the
      two never collapse into one figure

## Notes
Not needed for Slice 1 — no agreement model exists yet, so no contract type is being billed
from anything. Filed now because the cost of discovering it in January, mid-season, with a
disputed invoice on the desk, is unrecoverable: the hours are gone.

Contract type itself lives on the agreement (`visits.agreement_id` is a nullable seam today).
