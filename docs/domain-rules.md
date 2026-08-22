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
- **Labor hours** — decimal, sum of all crew-member time on site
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
3. Labor hours = (departure - arrival) × crew size, with manual override for breaks or cross-crew help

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
- `requires_access_code` — boolean, surfaces the note at the top
- `animal_warning` — boolean, surfaces the note at the top
- `no_salt` — boolean, critical for snow (liability if you salt against instruction)
- `do_not_service_if_suspended` — always true, enforced by customer status (Slice 2)

### Display rule
Standing crew notes are shown:
- On the property detail screen (office and crew)
- On the daily route sheet, inline with the address
- In the crew mobile app, as a required-acknowledgment interstitial before starting a visit (for high-stakes flags only, not all notes)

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

6. **Standing crew notes replace the paper in the truck.** Mostly free text, with structured boolean flags for high-stakes notes (access code, animal warning, no salt).

7. **Drive time is route-dependent, not a property attribute.** Remove it from the wireframe property detail card. Calculate it from lat/lng at route-planning time or record it per-visit.

8. **Trade vocabulary matters.** Use "visit" (not task), "crew" (not team), "per-push" (not per-event), "turf area" (not lawn size). Generic terms signal "made by someone who has never run a route."

9. **Fuel is overhead, not a per-visit material,** and bagged versus bulk of the same substance are two materials with no conversion between them. See § 8 — both are ways the materials cost report silently becomes garbage.
