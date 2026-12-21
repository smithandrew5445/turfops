# Domain Rules — Slice 1

Authoritative business rules for property records and visit tracking in small lawncare, landscaping, and snow-removal operations. Written by `green-thumb` for `bedrock` to model into schema.

---

## 1. VISIT STATUS LIFECYCLE

### Legal transitions

```
scheduled → in_progress → complete
scheduled → skipped
scheduled → canceled
in_progress → complete
in_progress → canceled
```

### Terminal states

- `complete` — terminal, immutable
- `skipped` — terminal, immutable
- `canceled` — terminal, immutable

### Illegal transitions

- Cannot move OUT of a terminal state
- Cannot go `complete → in_progress` (already terminal)
- Cannot go `skipped → scheduled` (generate a new visit instead)
- Cannot go from `in_progress` back to `scheduled` (use `canceled` and create a new visit)

### Required data by terminal state

#### `complete`
MUST capture for job costing:
- assigned crew(s) — see cross-crew help rules
- arrival timestamp
- departure timestamp
- equipment used (comma-separated or FK to equipment table)
- labor hours (calculated from timestamps, editable for manual correction)
- revenue amount (nullable for seasonal flat contracts where individual visits aren't separately billed)
- optional: crew note (free text)
- optional: photos with metadata

#### `skipped`
MUST capture:
- `skip_reason` — enumeration, not free text, for reporting
- `skip_note` — nullable free text for detail
- `is_billable` — boolean
- `rescheduled_to` — nullable date or FK to a new visit

**Real skip reasons (enumeration values):**
- `rain` — not billable
- `snow_below_trigger` — not billable (snow contracts typically activate at 1-2" accumulation)
- `equipment_failure` — not billable
- `customer_request` — context-dependent billability
- `gate_locked_no_access` — billable if customer error, not if our scheduling error
- `unsafe_conditions` — not billable (ice on slope, electrical hazard, etc.)

**Critical business rule:** A skipped visit is routine, not exceptional. Rain delays happen 2-4 times per month during mowing season in the Midwest. A system without a first-class `skipped` status gets lied to — crews will mark visits `complete` to avoid friction, corrupting job-costing data.

#### `canceled`
MUST capture:
- `cancel_reason` — enumeration
- `cancel_note` — nullable free text
- `canceled_by` — FK to user (office vs. crew attribution matters)
- `canceled_at` — timestamp

**Real cancel reasons:**
- `customer_canceled_service` — they're dropping us
- `scheduling_error` — we booked it wrong
- `crew_unavailable` — illness, no-show, truck breakdown
- `duplicate` — two visits scheduled by mistake
- `converted_to_different_service` — mowing became a cleanup, different pricing

**Distinction between skipped and canceled:**
- **Skipped** = "we intended to do this work today, conditions prevented it, we will reschedule"
- **Canceled** = "this visit is not happening as planned, no immediate reschedule"

Skipped visits often auto-generate a rescheduled visit (rain today → mow tomorrow). Canceled visits do not.

---

## 2. WHAT A COMPLETED VISIT MUST RECORD

For job costing to work, every completed visit captures:

### Core revenue and cost data
- **Revenue** — decimal, the amount this visit generates (nullable for seasonal flat snow contracts)
- **Labor hours** — `visits.labor_hours`, `numeric(6,2)`. The sum of all crew-member time on site:
  three people for one hour is **3.00**, not 1.00
- **Crew size** — `visits.crew_size`, `smallint`, 1–20. **How many people were on this stop**, and
  the reason `labor_hours` is auditable at all (TURF-020). Without it the one number every
  profitability query divides by cannot be checked against the timestamps that supposedly produce
  it: 6.0 hours on a 3-hour visit is correct for two people, wrong for one, and nothing said which.
  Recorded per **visit**, never on the `crews` row — crew composition changes daily, and a nominal
  size on a crew would be read as the real one by the first report needing a denominator
  (TURF-031). Captured in the field as a **stepper**, never a text field
- **Labor cost** — calculated field if you have per-worker pay rates in the system; otherwise office-only entry
- **Equipment used** — which mower/trimmer/truck, for equipment right-sizing analysis later
- **Materials used** — nullable, structured as line items (material FK, quantity, cost) — critical for snow (salt) and treatments (fertilizer)

### Time tracking
- **Arrival timestamp** — when the crew arrived on site
- **Departure timestamp** — when the crew left
- **Source** — `manual | geofence` for both timestamps

**How labor time is actually captured in the field:**

Crews do NOT run individual stopwatches. Real-world capture:
1. Foreman notes arrival time when the truck parks (often to the nearest 5 minutes)
2. Foreman notes departure time when they're packed and pulling away
3. Labor hours = (departure − arrival) × `crew_size`, with manual override for breaks or cross-crew
   help

**The tolerance, and why it is asymmetric.** `visits_labor_hours_reconcile` allows
`labor_hours ≤ (span + 5 min per worker) × crew_size + 0.01` and imposes **no floor at all**. Below
the product is normal and must stay expressible: a break, a hand who left at noon, one person
loading the trailer while two finish. Above it is not a correction, it is impossible — nobody works
more hours than the crew was on site. The 5-minute per-worker grace exists for the office's manual
corrections and for rounding on very short visits, not for the field path, which stores exactly
`span × crew_size`.

**A crew size of 1 with no override is the default state, not a signal.** The field app defaults the
stepper to the day's own established count (the most recent completed stop), which is why the number
is usually right with zero taps. A crew of three does not become a crew of one between addresses.

Do NOT design for per-worker punch-in/punch-out at each property — that is enterprise construction software ceremony, not small lawncare reality. The foreman is responsible for the time entry, typically at the end of the route or day, referencing notes on paper or a phone photo of the truck odometer.

**Geofenced capture is deferred (Slice 4 decision).** When built, it writes to the same fields with `source: 'geofence'`. The schema is identical whether a human or a geofence writes it.

### Crew assignment
- **Primary crew** — FK to crew table
- **Assisting crews** — many-to-many via a join table, see cross-crew help below

### Optional but high-value
- **Crew note** — free text, replaces the foreman's margin scribbles ("sprinkler head broken", "gate latch sticking")
- **Photos** — many-to-one FK to visit, each photo carries:
  - uploader (FK to user)
  - source: `crew | customer` — customer-submitted photos are untrusted and have a different lifecycle (they're a request, not a service record)
  - timestamp
  - S3 path

---

## 3. CROSS-CREW HELP

### The business reality
Crew 1 finishes their route early and radios to help Crew 2 at an address. Happens 1-2 times per week in a 3-crew operation, more often during spring cleanup when routes are unpredictable.

### What must be recorded
**Per visit, not per property** — this is a per-visit many-to-many:
- Primary crew (the one assigned the visit)
- Assisting crews (zero or many)
- Time each assisting crew spent on site (nullable if you only track that they helped, not for how long)

### Why per-visit matters
If you record cross-crew help only at the property level, you lose the time-series data needed for:
- Per-crew profitability (did Crew 1's help make Crew 2 more or less efficient over time?)
- Route density optimization (is Crew 1 finishing early because their route is too light?)

### Schema implication
A junction table: `visit_assisting_crews` with FKs to `visit_id`, `crew_id`, and nullable `labor_hours`.

### Reporting implication
When calculating "revenue per hour by crew," assisting hours count AGAINST the assisting crew's productivity (they spent time but earned no direct revenue) and REDUCE the labor cost attributed to the primary crew. This is correct — it reflects reality.

**Office-only metric, never crew-visible** — see roadmap Slice 6 cautions. Showing per-crew revenue can damage trust if job mix is uneven.

---

## 4. THE FOUR SEASONS

Small green-industry operations have four distinct revenue seasons, each with different data needs:

### Spring cleanup (March–April in the Midwest)
- **Service type**: one-time, typically quoted
- **Work**: remove winter debris, edge beds, cut back ornamental grasses, first mow of the year (often bagging because it's tall)
- **Pricing**: per-property quote, often hourly time-and-materials because conditions vary wildly (wet ground, more debris than expected)
- **Data needs**: labor hours, disposal volume (bags hauled), disposal fees
- **Common over-run**: estimates are frequently wrong because you can't see how much debris is under snow when you quote it in February

### Mowing season (May–October)
- **Service type**: recurring, weekly or biweekly under a seasonal agreement
- **Work**: mow, trim, edge, blow
- **Pricing**: flat rate per visit or seasonal flat (28 visits for $X total)
- **Data needs**: visit duration for route optimization, skip tracking for rain delays, crew notes for property-specific quirks (gate codes, bag vs. mulch)
- **The core revenue season**: 60-70% of annual revenue for a mowing-focused operation

### Fall cleanup (October–November)
- **Service type**: one-time, typically quoted
- **Work**: leaf removal, final mow, bed cleanup, gutter cleaning (some operators)
- **Pricing**: per-property quote, sometimes tiered (1-pass vs. 2-pass if leaves are heavy)
- **Data needs**: labor hours, disposal volume, number of passes (if you return for a second cleanup after more leaves fall)
- **Common add-on**: mulch or aeration, sold during the fall visit while you're on site

### Snow and ice management (December–March)
**This is a structurally different business model.** Snow is event-driven, overnight, compressed across all clients at once, and has different contract types and liability exposure.

#### Contract types (all four are common)
1. **Per-push** — fixed rate per event, typically with a trigger depth (e.g., "push at 2 inches, $120 per push")
2. **Per-inch tiers** — escalating rate (0-3" = $80, 3-6" = $140, 6"+ = $200)
3. **Seasonal flat** — customer pays a flat seasonal fee, operator absorbs weather risk (light winter = high margin, heavy winter = low margin)
4. **Hourly time-and-materials** — rare for residential, common for commercial or per-storm emergency calls

#### Trigger depth
Most contracts activate at 1-2 inches of accumulation. This is a CONTRACT FIELD, not a visit field. A visit records actual accumulation.

#### What a snow visit must record that mowing does not
- **Accumulation** — decimal, inches of snow (determines billing for tiered contracts)
- **Materials used** — salt or de-icer, tracked by quantity and cost
  - Common: "50 lbs salt, $8 material cost, $35 billed to customer"
  - Some customers request NO salt (pets, environmental) — standing crew note
- **Service area** — "driveway only" vs. "driveway + walk + stairs" — affects pricing
- **Liability timestamp** — arrival and departure timestamps are REQUIRED for slip-and-fall protection, not optional nice-to-have
- **Liability photos** — timestamped photo of the cleared area is best-practice CYA
- **Contract type** — FK to the agreement (per-push / per-inch / seasonal / hourly)

#### Why snow is event-driven
A 4-inch snowfall means every client on a per-push or per-inch contract gets a visit, all in the same 6-hour overnight window. Routes are compressed, not spread across a week like mowing. Crew size doubles (you hire plow subcontractors). The work is time-sensitive (driveways must be clear by 6am for customers to get to work).

#### Operational differences
- Snow work is often solo (one truck, one driver with a plow), not a crew
- Equipment is specialized (plow truck, salt spreader, skid steer for commercial lots)
- Scheduling is reactive (weather forecast triggers a "push event" across all contracts), not planned like a mowing route
- Billing is immediate (invoice sent same day or next day, not batched monthly like mowing)

### Schema implication
Visits need:
- `service_type` — enum: `mowing | cleanup_spring | cleanup_fall | snow | landscape | treatment`
- `accumulation_inches` — nullable decimal, snow only
- `materials_used` — JSON or separate line-item table
- FK to `agreement` (nullable for one-offs, required for recurring mowing or seasonal snow)

Do NOT model snow as "a recurring mowing visit but in winter" — the trigger, pricing, materials, and liability data are all different.

---

## 5. PROPERTY vs CUSTOMER

### The distinction
- **Customer** = billing entity, the person/company who pays
- **Property** = service location, the address where work happens

### Why they're separate tables
**Commercial accounts** — an HOA, apartment complex, or commercial property manager is ONE customer with MANY properties.

Example:
- Customer: "Westfield Commons HOA"
- Properties:
  - 100 Main St (entrance monument)
  - 150 Main St (playground)
  - 200 Main St (pool area)
  - 40 individual home addresses for snow service only

One invoice, one contact, one payment method, many service locations.

**Residential accounts** — typically one customer, one property, but not always. A landlord might have 5 rental properties, one billing contact.

### What belongs on CUSTOMER
- Billing contact name, email, phone
- Billing address (if different from service address)
- Payment terms (net-30, credit card on file, etc.)
- Invoice delivery preference (email, mail, QuickBooks sync)
- Customer status: `active | suspended | inactive`
  - `suspended` — non-payment, hard visual block on field screen so crews don't work (Slice 2)
- Customer type: `residential | commercial | government`
- Customer since date
- Nullable: sales tax exemption certificate (for government/non-profit customers)

### What belongs on PROPERTY
- Service address (street, city, state, zip)
- Geocoded coordinates (lat/lng, cached at creation, used for routing and maps)
- Property type: `residential | commercial | industrial | municipal`
- Turf area (square feet)
- Estimated service time (minutes, per service type if needed)
- Access notes: gate width, locked gate, code, dogs, parking
- Site characteristics: slope, obstacles, beds, trees
- **Standing crew notes** — see section 6

### What belongs on AGREEMENT (the recurring service)
- FK to customer (who pays)
- FK to property (where work happens)
- Service type: `mowing | snow | landscape_maintenance`
- Division FK (Lawncare / Landscape / Snow — user-editable table)
- Frequency: `weekly | biweekly | monthly | per_event` (snow)
- Active date range: start, end (null = ongoing)
- Pricing: rate per visit, or seasonal flat total
- For snow: contract type (`per_push | per_inch | seasonal_flat | hourly`), trigger depth

### Schema implication
`customers` table (1) ← (many) `properties` table (1) ← (many) `agreements` table (1) ← (many) `visits` table

**Critical: visits FK to property, not customer.** You need to know where the work happened for routing, but the customer relationship is one level up.

---

## 6. STANDING CREW NOTES

### What they replace
The paper in the truck. A laminated index card or a note clipped to the route sheet that the foreman checks before starting work at a property.

### What actually goes on the paper (real examples)
- Gate code 4417. Latch sticks — lift, don't pull.
- Two dogs. Confirm they're inside before opening the gate.
- Do NOT blow clippings toward the pool.
- Bag clippings Apr–Jun only; mulch rest of season.
- Snow: driveway only, NO SALT — dog paws. Owner requested.
- Key in lockbox, code 1234. Let yourself into backyard, lock behind you.
- Steep slope in back — use push mower, not rider.
- Owner works nights, do not arrive before 10am (noise).
- Bill to property manager, not resident. Do not discuss pricing with resident.

### Structure needed
**Mostly free text, with a few structured exceptions:**

Free text is correct for most crew notes — you cannot anticipate every site quirk. BUT, certain high-stakes notes should be FLAGGED for visibility:
- `requires_access_code` — boolean, surfaces the note at the top. **Access codes rotate, and the crew is who finds out.** Because crews can add but not edit (see edit permissions below), a stale code lives forever with the correct one appended beneath it and the panel shows two codes. The office merge step needs to be a real workflow with a queue or it will not happen; the flagged-note display must surface the NEWEST flagged note of a type most prominently.
- `animal_warning` — boolean, surfaces the note at the top. **Keep the note itself free text; do not narrow it to a pet-species picker.** The customer's own dog is not the only animal — loose neighbourhood dogs and, in the Midwest, ground wasps in late summer are the injuries that actually happen.
- `no_salt` — **not a boolean.** See § 6.1 below.
- `do_not_service_if_suspended` — always true, enforced by customer status (Slice 2)

### Display rule
Standing crew notes are shown:
- On the property detail screen (office and crew)
- On the daily route sheet, inline with the address — the driver plans the night from the list, so a flag marker visible at 03:40 changes behaviour where a panel shown after arrival does not. **Built 2026-08-22** (TURF-028 item (c)): icon-only and right-aligned, reusing the panel's own glyphs so a symbol means one thing on both screens, with the flag names spoken in the row's accessible label rather than carried by the icon alone. **Suppressed on rows that are complete, skipped, held or failed-to-save** — those rows are history, or are asking one specific question, and a gate code is irrelevant to a stop the crew must not work.
- In the crew mobile app, on the field job screen, as the most prominent block on the screen — **display, not consent**

~~In the crew mobile app, as a required-acknowledgment interstitial before starting a visit (for high-stakes flags only, not all notes).~~ **Struck 2026-08-22 by `green-thumb`, correcting a rule it had itself written.** A required-acknowledgement gate before Start must not be built. The reasoning is § 6.1–6.4 below and **ADR-0016**; **TURF-028** carries the approved work that replaces it.

### 6.1 `no_salt` is not binary

Customers requesting no salt are almost never asking for "leave it icy". They are protecting dog paws, a pet's stomach, replanted beds, a well, or concrete under warranty. **Most accept an alternative:** sand or grit for traction, or a pet-safe / plant-safe de-icer (CMA / urea class), often at their own cost and often supplied by them and left in the garage.

A boolean forces a false choice — violate the flag, or leave a hazard — and that false choice manufactures the entire "what does a crew who cannot comply do instead" problem.

The flag carries **what is permitted instead**:

- `none`
- `sand_or_grit_ok`
- `pet_safe_deicer_ok`
- `customer_supplies_own`

Free text continues to carry the *why*. Whether this is an enum on the flag or a second field was `bedrock`'s call.

**Built 2026-08-22** (TURF-028 item (a), migration `0005`). It is a `no_salt_alternative` enum column on `properties`, `not null default 'none'`, with a check constraint `properties_no_salt_alternative_needs_flag` — an alternative is only meaningful as a *narrowing* of a prohibition, so it is refused without `is_no_salt`. An enum rather than free text because item (d) has to compare what was **applied** against what was **permitted**, and a match needs a fixed vocabulary.

The crew-facing line is one function, `noSaltNoteBody`, called by both the office record query and the crew route query: an office screen promising sand while the crew screen forbids everything is the failure the shared `StandingNotesPanel` exists to prevent, one layer down. The prohibition still leads the sentence — the permission follows it, and never replaces it.

This is also **a fall sales conversation the office should be having at agreement time**, not a decision a driver makes alone at 4am. Capturing the field is what makes that conversation possible.

**The declining case is legitimate and must never be hard-blocked.** "I read the no-salt flag and I am salting anyway" is correct when there is freezing rain on a walk to a front door: that is a slip-and-fall with a human on the other end, and dead hostas are a plant. Salt or de-icer applied to a `no_salt` property is recorded with an explicit reason — **as a business fact, never as a consent** — at the moment of application, not before the visit.

Do **not** reuse the phone-the-office pattern from the suspended-account hold. That pattern is right for *credit* decisions, where the office knows something the crew does not, and wrong for *ice* decisions, where the crew is standing on it and the office is not. In a 3-crew operation the office **is** the owner, who at 4am is usually driving a truck: no out-of-band channel exists during a snow event.

### 6.2 When a flag may stop work — the four-part threshold test

A flag may block Start only if **all four** hold:

1. **Irreversibility** — non-compliance causes harm that cannot be undone on site. (Salt: yes, the beds are dead. Access code: no — a wasted drive costs 20 minutes and fuel, and reality already punishes the crew, which is a self-correcting loop.)
2. **The point of no return is at Start** — the crew still has the information available and actionable at the moment they act. If the harm happens mid-visit, the gate is in the wrong place: put the control on the action.
3. **Compliance is possible** — there is always a lawful action that honours the flag. If honouring it can force an unsafe outcome, the gate manufactures a violation rather than preventing one.
4. **The record has a named actor** — if attribution lands on whoever is holding the tablet, the record is not evidence.

`no_salt` passes 1 and fails 2, 3 (sheet ice) and 4 (subcontractors — see § 4). **Today's flag list is empty under this test.**

The enforcement-point rule that follows: the `no_salt` mistake happens roughly 40 minutes into the visit, when the spreader goes on, not at Start. A tap at 04:12 and a spreader pull at 04:51 are separated by the entire job. `animal_warning` is the same — the dog is behind the gate, and looking before opening the latch is what prevents a bite, not a tap in the truck.

### 6.3 Why a pre-work consent record is liability-generating and unattributable

Written down because the gate will otherwise be re-proposed.

**It is not evidence.** No carrier asks whether a crew tapped an acknowledgement. Claims turn on timestamped arrival/departure, accumulation, materials applied, and photos — all of which § 4 already requires.

**It is a worse position in a customer dispute.** *"Your crew acknowledged the no-salt request at 04:12 and salted anyway"* is worse than "we made a mistake": it converts negligence into documented knowing disregard.

**Its actor is a device, not a person.** Most crew members never log in, and snow crews include hired plow subcontractors (§ 4: crew size doubles). On a snow night the person holding the tablet is most often not an employee, and is the least trained on the property's quirks.

**And it decays into a reflex that costs real documentation.** Week one the driver reads it. Week two they tap it from memory while pulling into the drive — same button, same answer, and standing notes only change a few times a year. Week three, if the tap ever blocks work, they revert to paper on the passenger seat and enter it at the shop later, badly, from memory — which takes arrival/departure timestamps and salt quantities with it. **A gate meant to reduce liability reduces the documentation instead.**

A consent record whose actor is a device, held by a subcontractor, tapped by muscle memory, is not evidence — **it is a false record with an evidentiary shape.** This trap is inherent to pre-work consent in this trade and is not avoidable by better design.

What is honest and approved instead: **log that a flag was DISPLAYED**, not acknowledged. No friction, no false consent, and useful for the owner's coaching case. Its wording must never be dressed up as consent.

### 6.4 Absent notes and stale notes behave differently

Governing trade fact: **standing notes change on the order of months, not hours.** The route is volatile; the notes are near-static.

- **ABSENT → Start unavailable**, with the reason stated and a retry. Starting work at a property with an unknown gate code and an unknown dog is where the software has made things worse than the paper it replaced.
- **STALE → Start fully available.** Show the fetch time; do not degrade the button. A 50-minute-old gate code still beats no gate code. Blocking a snow driver in a dead zone over 50-minute-old notes would reintroduce the exact failure TURF-027 was built to fix, as policy.
- TURF-027's escalating staleness notice past 45 minutes is calibrated for the **route** and must not be reused as a gate on **notes**.
- If notes and route can carry separate timestamps, show them separately — "Route as of 03:40, notes as of yesterday 18:00". One blended figure makes near-static notes look alarmingly old and trains the crew to ignore the label. **Built 2026-08-22** (TURF-028 item (e)): the notes panel carries its own date from the property's `updated_at` — when the record last *changed*, which is the driver's real question ("is this the code from before or after the change dispatch mentioned?"), not when the tablet last reached the server. Absent when there are no notes, because a date under an empty panel is noise.

**The ABSENT case cannot currently arise, so nothing gates on it** (TURF-028 item (e), checked 2026-08-22). The flag columns and `crew_notes` arrive in the *same row of the same query* as the route stop, and there is no try/catch in the field data path — so either the whole document loaded or the page failed. There is no state where the route is present and the notes are missing. A property with genuinely no notes returns an empty list, which is **not** the same thing and must not block Start: a property that has never needed a note is the normal case, and gating on it would stop work at most stops in the book. Revisit when notes get their own fetch — TURF-025 is the likely trigger.

### 6.5 Flags must be scoped, or they stop being read

A `no_salt` flag on a July mow is noise, and noise is how the amber panel stops being read by October. **Banner blindness, not the absence of a gate, is the real threat to these flags.** Flags are scoped to service type and/or season.

**Built 2026-08-22** (TURF-028 item (b)). No schema change — scoping is a pure function of `(flag, service_type)` and both are already on the crew stop, so it is a filter in the crew note derivation. The matrix: `no_salt` on `snow` only; `access_code` and `animal_warning` on every service type, because a gate is locked whatever you came to do and the dog is there in January.

Three properties of the implementation that are decisions, not details:

- **Allowlist-shaped**, not a list of types to hide on. This filter *hides a liability flag*, the opposite direction from the rest of TURF-028, so its failure mode must be the safe one: a seventh service type added later shows the new type nothing until someone decides, rather than silently showing it everything.
- **Applied once**, after all flags are assembled, so a fourth flag — TURF-037's where-snow-may-not-be-piled — cannot be added without passing through the scope decision.
- **The office property record is NOT scoped.** A property has no service type, and the office is doing agreement-time planning that needs the whole picture. The asymmetry with the crew screen is asserted in both test files so it reads as intentional rather than as an oversight to reconcile.

**Not scoped by season**, which this section offers as "and/or": a date range is a second thing to get wrong, and `snow` already carries the seasonality implicitly. A snow visit in July is a data-entry problem, not a case to design for.

Free-text notes are never filtered. The operator wrote them for this property and we do not know which service type they meant — scoping them would be the software deciding it knows better than the paper it replaced.

Also missing from the flag set, with more urgency than `requires_access_code`: **where snow may not be piled** — see § 6.6.

### 6.6 Where snow may not be piled — the highest-liability snow note in the trade

Piling snow on a septic field, over a hydrant, against a garage door, blocking a neighbour's sightline, or on turf that will be dead in April causes more disputes and more real damage than a missed access code. Unlike salt, **the damage is done by the FIRST push and is unfixable.** Related site facts in the same family: driveway markers and stakes, and irrigation heads near the plow line.

This belongs in the flag set. **TURF-037** carries it. **Built 2026-12-21**: `properties.snow_pile_restrictions`, free text whose presence is the flag. It is scoped to `snow` on the crew screens and unscoped on the office record, and driveway markers and irrigation heads go in the same note.

### Edit permissions
Office can edit anytime. Crew can ADD notes (field conditions change), but cannot delete or edit existing notes (prevents accidental loss of critical info like gate codes). Office reviews crew-added notes and merges them into the canonical note.

---

## 7. TRADE VOCABULARY — Correct terms for Slice 1 entities

Use these terms in schema, UI, and docs. Avoid generic software terms that have no meaning to an operator.

| CORRECT | NEVER |
|---------|-------|
| **visit** | task, job, event, appointment |
| **property** | site, location, address, job site |
| **customer** | client, account (account is acceptable for commercial) |
| **crew** | team, worker, employee, technician |
| **route** | schedule, itinerary, run |
| **agreement** | contract, subscription, plan |
| **division** | department, category, service line (all acceptable, division is most common in this trade) |
| **standing crew note** | property note, site note, instructions |
| **accumulation** (snow) | snowfall, depth, amount |
| **per-push** (snow) | per-visit, per-event |
| **trigger depth** (snow) | threshold, minimum |
| **turf area** | lawn size, grass area, mowing area |
| **obstacles** | hazards, items, objects |

### Why this matters
Generic terms like "task" or "event" are invisible to an operator. They signal "made by someone who has never run a route." Trade vocabulary signals "this software understands my business."

---

## 8. CONSUMABLES — WHAT IS A PER-VISIT MATERIAL AND WHAT IS OVERHEAD

Added 2026-08-21 by `green-thumb`, while ruling on the owner's request for a record of frequently
ordered material. Both rules below are trade facts, not ticket scope; **TURF-016** is where they
are implemented and **ADR-0015** covers why the supplier stays a text field.

### Fuel is not a material

Fuel is the single largest consumable spend in this operation and it is **overhead allocated
across a route**, never a per-visit line item. You cannot attribute a tank to fourteen driveways.
A truck fills once and services a whole day; the split across stops would be invented.

If fuel is ever recorded as a per-visit material, every per-visit materials figure and the entire
materials variance report becomes garbage. This is the same rule § 7 above already applies to
trimmer string — fuel is stated separately only because it is large enough that somebody will
assume it must be tracked per job.

**Billable per-visit materials** are the ones that physically stay at the property: salt and
de-icer, mulch, fertilizer and treatment product, seed, plants, decorative rock. **Overhead** is
what the truck and the machines consume getting there and running: fuel, trimmer string, oil,
blades, filters.

### Bulk versus bagged is a unit trap, not a naming problem

The same substance arrives in structurally different commercial forms at wildly different unit
prices, and the operator switches between them **mid-season on availability** — bagged salt when
the yard is out of bulk, bulk when it is not.

Model them as **separate materials with separate units**: "Safe-T-Salt, 50 lb bag" and "Bulk rock
salt, ton". **Do not build a unit conversion between them.** 2,000 lb of bagged salt and one ton
of bulk salt are not the same product commercially — the price gap between them is real, it is
the price signal the owner actually wants to see, and a conversion table hides it by making the
two look interchangeable.

The same trap applies to mulch (bagged cubic feet versus bulk cubic yards) and to any product
sold both ways.

---

## CORRECTIONS TO ROADMAP AND WIREFRAMES

### 1. Wireframe property detail: "Drive time from prior"
**Problem:** This is route-sequence-dependent and visit-specific, not a static property attribute.

Drive time from 412 Ridgeway to the shop is different from drive time from 500 Oak St (the prior visit) to 412 Ridgeway. Drive time depends on:
- Which route (day of week) the property is on
- What the prior visit in the sequence is
- Time of day (traffic)

**Correct model:** Drive time is calculated from geocoded coordinates at route-planning time, or recorded per-visit if you're tracking actual odometer and timestamps (Slice 4). It is NOT a property attribute.

**Fix:** Remove "Drive time from prior" from the property detail card. If you want estimated drive time for routing, calculate it from lat/lng when displaying the route, not as a stored property field.

### 2. Wireframe property detail: "Mow time: 45 min"
**Good, but incomplete.** This is an ESTIMATE, not actual time. Actual time is recorded per visit and will vary (wet grass, tall grass, obstacles in the way). The property detail should show:
- Estimated time (for quoting and route planning)
- Average actual time (calculated from completed visits)
- Range or variance flag (if actual time is consistently over/under estimate)

**Fix:** Label it "Est. mow time: 45 min" and add a second line "Avg actual: 52 min (last 10 visits)" once you have data.

### 3. Roadmap Slice 1: "Divisions as a table seeded with Lawncare / Landscape / Snow, user-editable"
**Correct.** These are the three core divisions, but some operators add:
- Treatment / Fertilization (separate crew, separate license in many states)
- Irrigation (specialized, not all operators offer it)
- Holiday lighting (seasonal revenue, some operators run it as a separate division)

Keep it user-editable. Do NOT hard-code three values.

### 4. Roadmap Slice 1: "Nullable `agreement_id` so recurrence is additive later"
**Correct.** One-offs (cleanups, special projects) do not have an agreement. Recurring mowing and seasonal snow do. Making it nullable from day one is the right design.

### 5. Wireframe activity feed: "Reason: rain, 1.4". Not billed. Rescheduled to Aug 8, completed."
**Excellent.** This captures the real lifecycle. Only add: `rescheduled_to` should be a nullable FK to the rescheduled visit, not just a text date, so you can trace the chain.

### 6. Roadmap Slice 1: "Photos with explicit uploader and source (crew | customer)"
**Correct.** Customer-submitted photos are untrusted external upload and are a REQUEST, not a service record. They need moderation and a different lifecycle. Getting this right in the schema from day one avoids a painful migration later when you add the customer portal.

### 7. Missing from wireframe: Materials used
**Gap.** The wireframe shows a completed snow visit but does not display materials (salt). Add a line: "Materials: 50 lbs salt — $8 cost, $35 billed" (if tracked).

Mowing visits typically do not use billable materials (gas and trimmer string are overhead, not per-job line items). Landscape and treatment visits do (mulch, fertilizer, plants). Snow visits always do (salt/de-icer).

**Fix:** Add a materials line to the activity feed for visits that record materials. Make it conditional — if no materials, don't show the line.

### 8. Roadmap Slice 6: "Dual-service optimization: flag addresses where lawn and landscape work could be done in one trip"
**Good idea, but needs per-visit data to work.** You need to know:
- Which crew does lawn, which crew does landscape (are they the same crew?)
- When lawn visits are scheduled vs. when landscape visits are scheduled
- Whether combining them would exceed truck capacity (a landscape job might need materials that don't fit on a mowing truck)

This feature is DATA-LIGHT until you have months of visit history showing "we went to this address twice in one week, different crews, could we have combined it?"

**Not a correction, just a caution:** Don't overestimate how often this happens. Most landscape work is seasonal (spring mulch, fall planting), not recurring, so there's less opportunity for bundling than you'd think.

---

## SUMMARY OF MOST IMPORTANT RULES

1. **Skipped visits are routine, not exceptional.** Rain delays happen 2-4 times/month. `skipped` must be a first-class terminal state with structured `skip_reason` enum and `is_billable` flag.

2. **Snow is a different business model.** Per-push/per-inch/seasonal/hourly contracts, trigger depth, accumulation tracking, materials (salt), and liability timestamps are REQUIRED, not optional. Do not model snow as "mowing but in winter."

3. **Cross-crew help is per-visit, not per-property.** A many-to-many junction table with nullable `labor_hours` lets you track "Crew 1 helped Crew 2 today" for profitability analysis.

4. **Labor time is captured as arrival/departure by the foreman, not per-worker punch.** Real-world: foreman notes times to the nearest 5 minutes, often at end of route, referencing paper notes or a photo of the truck odometer.

5. **Property vs. Customer distinction is mandatory.** Commercial accounts (HOA, property manager) are one customer, many properties. Visits FK to property, not customer.

6. **Standing crew notes replace the paper in the truck.** Mostly free text, with structured flags for high-stakes notes (access code, animal warning, no salt, and — missing today — where snow may not be piled). **`no_salt` is not a boolean:** it carries what is permitted instead (§ 6.1). **No flag gates the Start button by acknowledgement** — a flag may stop work only if it passes all four parts of the § 6.2 threshold test, and today's flag list passes none of them. A pre-work consent record in this trade is a false record with an evidentiary shape (§ 6.3, ADR-0016). Absent notes block Start; stale notes do not (§ 6.4).

7. **Drive time is route-dependent, not a property attribute.** Remove it from the wireframe property detail card. Calculate it from lat/lng at route-planning time or record it per-visit.

8. **Trade vocabulary matters.** Use "visit" (not task), "crew" (not team), "per-push" (not per-event), "turf area" (not lawn size). Generic terms signal "made by someone who has never run a route."

9. **Fuel is overhead, not a per-visit material,** and bagged versus bulk of the same substance are two materials with no conversion between them. See § 8 — both are ways the materials cost report silently becomes garbage.
