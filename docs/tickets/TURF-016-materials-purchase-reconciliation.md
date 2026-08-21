# TURF-016: Materials purchases, so the cost report reconciles

Slice: 6 — profitability analysis. Not before.
Status: todo
Size: M

## Why
`visits.materials_cost_micros` is an **estimate presented as a fact**. Nobody weighs a spreader.
The operator buys a pallet of bagged salt or three tons off the pile, then spreads "about a
hopper and a half" across 14 driveways on one storm. What the foreman actually knows per stop is
quantity to the nearest bag; the dollars are quantity × the season's unit cost.

So the per-visit figure will never sum to what the salt supplier was paid — bags get spread on
our own lot, some is wasted, some is still on the pallet in April, and "half hopper" estimates
do not add up to a ton.

`green-thumb`'s point, which is the reason this ticket exists rather than a comment: an operator
shown one tidy number that disagrees with their bank statement **stops trusting the report**.
That is worse than having no report.

## The failure this prevents
The Slice 6 account roll-up reports "salt cost $198" for Westfield Commons across the season.
The operator knows he spent $4,200 on salt. The two numbers cannot be reconciled from anything
in the database, so he cannot tell whether the report is wrong, the estimate is wrong, or he is
losing money. He goes back to the spreadsheet, and the profitability feature — the entire point
of Slice 6 — is dead on arrival.

## Acceptance criteria
- [ ] A materials purchase record: material, quantity, unit, total paid, purchased-on date,
      supplier
- [ ] Unit cost is derived per purchase, so a November $6.50/bag and a January $11/bag shortage
      price coexist as history
- [ ] Per-visit cost stays FROZEN at write time. A later purchase at a different price must
      never rewrite an earlier visit's recorded cost
- [ ] The seasonal report shows the summed per-visit estimate **and** the actual purchase total
      **with the variance visible** — not one blended number
- [ ] Season boundaries are explicit, since a snow season crosses a calendar year
- [ ] Tests: variance is surfaced rather than absorbed; a mid-season price change leaves prior
      visits untouched

## Notes
Do not build now. `visits.materials_cost_micros` keeps being written today so the data exists
when this ships — CLAUDE.md: build the data to run the analysis even when the analysis ships
later. The schema comment on that column carries the same warning for anyone who reads it first.
