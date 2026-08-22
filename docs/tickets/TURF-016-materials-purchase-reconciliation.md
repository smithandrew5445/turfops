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

## The material catalogue is this ticket's survival condition

Added 2026-08-21. The owner asked for a record of "material we frequently order."
`green-thumb` approved it **as part of this ticket, not as a ticket of its own** — a
**catalogue** (things we reorder) is a different thing from a **ledger** (what we bought), this
ticket has only the ledger, and without the catalogue the ledger does not get filled in.

Two reasons, both of which are about this ticket working at all:

1. **Form speed.** The purchase record above has six fields to type. An owner entering a salt
   purchase at 6am after a storm, on a phone, will do that twice and then stop. Picking
   "50 lb bag — Morton Safe-T-Salt" reduces entry to quantity + total + date. **A ledger nobody
   fills in is worse than no ledger**, because the variance report then shows a *fake* variance
   — which is the exact failure this ticket exists to prevent.
2. **Unit-cost comparability.** "3 tons", "60 bags" and "a pallet" are not comparable without a
   stable unit definition. That definition is the catalogue row.

**Grown from use, not seeded.** Entering a purchase for a material that does not exist creates
it, once. The list is therefore exactly what this operation has bought, ordered by recency,
which self-prunes. Seed only the handful the demo consumes — salt, ice melt, mulch, fertilizer,
grass seed, five rows. A material with one purchase in two seasons is **hideable, never
deletable**, because a purchase points at it.

**Explicitly excluded: on-hand quantity, reorder point, par level, and current price.** The
first three turn this into inventory management, which contradicts this ticket's own premise —
nobody weighs a spreader and half a pallet is still there in April. An on-hand number would be
wrong within a week and would launder a guess into an authority (**ADR-0014**). `current_price`
is worse: price is a property of a *purchase*, this ticket already derives it there and freezes
per-visit cost at write time, so a price column on the material would silently compete with
that — and it is the field most likely to be read by mistake.

**Fuel is not a material.** Stating this explicitly because it is the obvious first entry
somebody would add. Fuel is the largest consumable spend and it is **overhead allocated across
a route**, not a per-visit line: you cannot attribute a tank to fourteen driveways. If fuel
enters `visits.materials_cost_micros`, every per-visit materials number and the whole variance
report becomes garbage. Same reasoning `docs/domain-rules.md` § 7 already applies to trimmer
string.

**Bulk versus bagged is a unit trap, not a naming one.** The same salt arrives as 50 lb bags and
as tons off a pile at wildly different unit prices, and the operator switches mid-season on
availability. Two catalogue rows — "Safe-T-Salt, 50 lb bag" and "Bulk rock salt, ton" — and
**no conversion table**. 2,000 lb of bagged and one ton of bulk are not the same product
commercially, and pretending they convert hides exactly the price signal the owner wants.

**`supplier` stays text.** No vendor entity; see **ADR-0015** for the full decline, including
why a plow subcontractor is a crew member rather than a supplier.

## Acceptance criteria
- [ ] A materials purchase record: material, quantity, unit, total paid, purchased-on date,
      supplier
- [ ] A material catalogue row carries ~5 fields and no more: name, unit
      (bag / ton / cubic yard / gallon / each), unit size where it matters (50 lb), a category
      or division so salt does not clutter a mulch picker, and an active flag
- [ ] The catalogue has **no** on-hand quantity, reorder point, par level, or current-price
      column, and a test or schema comment records why (ADR-0014)
- [ ] Entering a purchase for a material not in the catalogue creates the catalogue row once;
      the picker orders by recency of purchase
- [ ] A material with purchases against it can be deactivated but never deleted
- [ ] The seed adds exactly the five materials the demo consumes, not a starter catalogue
- [ ] Bagged and bulk of the same substance are separate rows, and no unit conversion exists
      anywhere in the code
- [ ] Fuel cannot be entered as a material, and nothing writes fuel into
      `visits.materials_cost_micros`
- [ ] The supplier input suggests previously used values, so price history does not fragment
      across "Morton" / "morton" / "Morton Salt Co"
- [ ] Unit cost is derived per purchase, so a November $6.50/bag and a January $11/bag shortage
      price coexist as history
- [ ] Per-visit cost stays FROZEN at write time. A later purchase at a different price must
      never rewrite an earlier visit's recorded cost
- [ ] The seasonal report shows the summed per-visit estimate **and** the actual purchase total
      **with the variance visible** — not one blended number
- [ ] Season boundaries are explicit, since a snow season crosses a calendar year
- [ ] Tests: variance is surfaced rather than absorbed; a mid-season price change leaves prior
      visits untouched

## Open question: disposal fees

**Recorded, not resolved.** Spring and fall cleanup generate dump and transfer-station fees.
`docs/domain-rules.md` § 4 already lists "disposal volume, disposal fees" as a data need for both
cleanup seasons, and the trade notoriously forgets them when pricing.

A disposal fee is structurally identical to a materials purchase but flowing the other way: a
per-visit cost, with a receipt and a real vendor, for which **no billable material comes back**.
Open: can this ticket's purchase record carry it — a material named "yard waste disposal" with
unit "cubic yard" and no billable counterpart — or does it need a sibling concept?

Note the naming hazard, which is the actual risk here: **the word "materials" is why disposal
would get skipped.** Whoever builds this ticket will read "materials" and not think of a dump
receipt, so the cost silently stays out of the variance report it belongs in.

## Notes
Do not build now. `visits.materials_cost_micros` keeps being written today so the data exists
when this ships — CLAUDE.md: build the data to run the analysis even when the analysis ships
later. The schema comment on that column carries the same warning for anyone who reads it first.
