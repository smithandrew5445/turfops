# TURF-060: per-vehicle daily odometer log

Slice: 4 — Manual trip and arrival logging
Status: **done** — schema (migration 0009), Server Action, outbox extension, crew prompt, seeded readings, and the office gap report all shipped 2026-08-27
Size: M

## NAMING DECISION — the table is `equipment_daily_logs`, not `vehicle_daily_logs`

**Owner decision, 2026-08-26.** This ticket was written specifying `vehicle_daily_logs` and the
implementation deliberately overrode it. The reason is in this ticket's own § The design and § Notes:
the narrow name "would force a rename migration or an inaccurate name", and `equipment.ts:82-84`
already commits that TURF-030's hour-meter readings are "the same shape as Slice 4 odometer readings".
Trucks get odometer columns now; hour-metered equipment gets its columns on the SAME table later, with
no rename on a table holding tax records.

**What shipped, and what the prose below still calls by the old name:**

| The ticket says | Reality |
|---|---|
| table `vehicle_daily_logs` | **`equipment_daily_logs`** |
| `src/db/schema/vehicle-logs.ts` | **`src/db/schema/equipment-logs.ts`** |
| migration `0010_vehicle_daily_logs.sql` | **`drizzle/0009_equipment_daily_logs.sql`** |
| `equipment_category` typed `text` | **the `equipment_category` enum** — `text` made the composite FK unimplementable, breaking all six integration files (see the schema file's comment) |

Read every `vehicle_daily_logs` below as `equipment_daily_logs`. The design is unchanged; only the
name is.

## Why

Mileage is the IRS deduction (~$0.67/mile, $10-15k/yr on a work truck), fuel allocation across divisions, and maintenance intervals. Today there is no odometer column anywhere and no vehicle concept in the schema.

Current practice is a paper log or a photo of the dash at the shop; ~10% of operators capture nothing and guess at tax time. This is the recordkeeping the owner actually needs to run the business, and the schema has nowhere to put it.

## Decisions the owner made — record them as decisions

**A typed integer, not a photo.** The integer is what the deduction and every roll-up read; a photo nobody transcribes is not a tax record. Prefill from the previous reading for that truck so it is usually a small edit rather than six fresh digits. Photo attachment is additive later and needs a `photos` change first — `photos.visit_id` is NOT NULL today, so an odometer photo has no home.

**Its own table with the outbox extended, not attached to a visit.** A truck's miles are not a per-stop fact, and the cross-crew case proves it: crew 1 finishes early and drives to help crew 2, and those miles belong to crew 1's TRUCK while the visit records crew 2's work. Attaching odometer to a visit would attribute miles to the wrong crew in exactly the case the owner cares about most.

## The design — from blueprint

**Trucks are already modelled — use `equipment` where `category = 'truck'`. Do NOT add a `vehicles` table.** 

`src/db/seed/equipment.ts:76-108` already seeds Truck 1 (F-250) and Truck 2 (F-350) with make/model/year/purchase price, and `EQ_F250` has an open `crew_equipment_assignments` row. A `vehicles` table would be a second spelling of an existing row, and it would break `parent_equipment_id` (which points the V-plow at the truck it is mounted on) and the one-open-assignment-per-equipment guard — forcing either duplicate columns or a polymorphic discriminator that makes both FKs unenforceable.

Also: `equipment.ts:82-84` already commits that TURF-030's hour-meter readings are "the same shape as Slice 4 odometer readings", so this table generalises to hour meters by relaxing one CHECK. Naming it `vehicle_daily_logs` and then discovering it needs `equipment_daily_logs` would force a rename migration or an inaccurate name. Use the general name from the start.

### Table: `equipment_daily_logs` — DONE

Shipped as `src/db/schema/equipment-logs.ts` (see the naming decision at the top of this file).

**Columns:**
- `id` uuid primary key
- `equipment_id` uuid notNull, FK → equipment on delete RESTRICT (it is a tax record; the row must survive equipment retirement)
- `equipment_category` text notNull, denormalised and pinned by a composite FK `(equipment_id, equipment_category) → equipment(id, category)` so the category cannot lie about the machine. Requires adding `unique (id, category)` to the `equipment` table — the same trick `visits_crew_fk` uses to enforce a join condition that references cannot express alone
- `log_date` **date not timestamptz** — it joins against `visits.scheduled_date`, and an overnight snow run belongs to ONE work day, not a span across two calendar dates
- `odometer_start_miles` integer nullable
- `odometer_start_source` odometer_source nullable
- `odometer_end_miles` integer nullable
- `odometer_end_source` odometer_source nullable
- `note` text nullable — "swapped trucks with Crew B", "shop loaner while F-250 is down"
- `recorded_by_user_id` uuid nullable, FK → users on delete set null (the audit answer an IRS record needs if the reading is ever questioned)
- `created_at` timestamptz notNull default now()
- `updated_at` timestamptz notNull default now()

**A separate `odometer_source` enum `['manual','telematics']` — NOT the existing `timestamp_source`.** The roadmap says `'geofence'` for odometer and that is wrong: a geofence cannot read a dash. The automatic writer is an OBD-II dongle or telematics — different device, different vendor, different accuracy story. Reusing the timestamp enum would put "geofence" beside a mileage figure no geofence produced. New enum: `pgEnum('odometer_source', ['manual', 'telematics'])`.

**Start-of-day is a nullable prefilled column, never required. Not a third reading — it is what makes each row self-contained.** End-only means daily miles are `today.end − yesterday.end`, so a missed day silently absorbs the gap into the next row and the row still LOOKS fine. With both, `end − start` needs no other row, and `today.start ≠ yesterday.end` becomes the honest flag for unlogged miles or a typo. The row tells its own story.

**Shop-return is NOT built** — decorative, and a third field is what makes foremen abandon the first two.

**No `deleted_at`, no `miles_driven` computed column, no stored dollar figure, no `crew_id` column.** All per ADR-0014. The derived crew comes from `crew_equipment_assignments` for `log_date`, which gets the cross-crew case right by construction: the truck row knows which crew had it that day, so borrowed-truck miles attribute correctly.

State the case the crew-derivation loses: an unrecorded one-day backup-truck swap attributes miles to the wrong crew for that day. Add a nullable override `crew_id` later if that proves common. Do not build it now on a guess.

### Indexes

- `unique (equipment_id, log_date)` — the load-bearing one, making the write an idempotent upsert so a double submit at a spinner updates rather than duplicates
- `(log_date, equipment_id)` — for the office "which trucks have no reading yesterday" gap report

### Check constraints — each with what it prevents

- `category in ('truck', 'skid_steer')` — only machines with odometers, and both are already in the enum
- Each reading paired with its source: `(start_miles is null) = (start_source is null)` and same for end
- **At least one reading present**: `(start_miles is not null) or (end_miles is not null)` — a row with a date, a truck and no number looks like a kept record and is not, and would fool the gap report
- Plausibility bounds `0 <= start_miles <= 2000000` and same for end, catching the extra-digit transposition (typing 123456 instead of 12345)
- `end_miles >= start_miles` as the ONE hard monotonicity rule — both numbers are on the same form in front of the same person, and a negative day corrupts an annual total

**Day-to-day monotonicity is a SOFT WARNING, never a constraint.** A per-row CHECK cannot see another row, and a transposed digit at 8pm must not block a foreman trying to close the day. The gap report flags `today.start < yesterday.end`; the operator fixes it the next morning.

**No future-date CHECK** — needs a non-immutable function (violates Postgres's constraint rules). Bound it in Zod validation.

### UI placement

A **persistent banner at the bottom of `/today` shown after ANY stop is closed**, not only after the last.

Why not gate it on "route empty": that would mean it never appears on a day dispatch extends a route at 3pm, and a control shown at every stop from stop 1 trains banner blindness. The foreman closes stop 1 at 9:30am, sees the odometer prompt, ignores it ("I'll do it at the end"), and never sees it again because two more stops got added.

**Never blocks anything.** A crew locked out at 6pm over a dash reading works on paper and enters everything badly from memory. This is a recordkeeping aid, not a gate.

### Offline

Needs a 4th queueable action beside `startVisit` / `completeVisit` / `skipVisit`, and an `entryForTrip(crew, date)` lookup beside the per-visit one, because the outbox is keyed by `visitId` today. An odometer row is keyed by `(equipment_id, log_date)` — no visit.

The offline code lives at **`src/offline/`**, not `src/lib/offline/` as first written. The action list is
`QUEUEABLE_ACTIONS` in **`src/offline/outbox-entry.ts`** (the pure core); the storage is
`outbox-store.ts`, the flusher `outbox.ts`, the sender `outbox-sender.ts`, the React surface
`use-outbox.ts`.

**`visitId` is load-bearing in that core, not incidental** — it is a required field on `OutboxEntry`, it
is the chain key in `readyChainHeads`, and `toSendRequest` merges it into every payload. So this is a
real widening of the entry type, not a new enum member. The unique index on `(equipment_id, log_date)`
makes the operation idempotent, so replays are safe.

### Migration — DONE

**ONE migration**, shipped as `drizzle/0009_equipment_daily_logs.sql`:
1. `create type odometer_source as enum ('manual', 'telematics')`
2. `alter table equipment add constraint equipment_id_category_unique unique (id, category)`
3. `create table equipment_daily_logs ( ... )` with all columns, FKs, and checks

Transactional. Apply in that order — the composite FK to `equipment(id, category)` requires the unique constraint to exist first.

**No backfill.** The table starts empty, and fabricating plausible readings for 71 seeded visits would make the gap report show kept records that do not exist. The office looks at the report on day 2, sees "no reading for Truck 1 yesterday", and knows that is TRUE — not wondering whether it is a bug or real.

**Seed rows are a SEPARATE deliberate change**, filed after this ships, and note that Truck 2 (`EQ_F350`) has NO open assignment row in the seed, so its miles derive to no crew. Fix that in the seed, or use Truck 1 for the seed odometer rows, but do not paper over the gap — it is a realistic case (backup truck with no regular crew) and the query must handle it.

### Portability

Clean. All core Postgres. No btree_gist needed (day grain means the unique index IS the non-overlap guarantee). $0/mo, no adapter. A VPS reads this table identically to how Vercel does.

## Acceptance criteria

- [x] Table `equipment_daily_logs` created with all columns, FKs, and check constraints as specified
- [x] Enum `odometer_source` created with values `['manual', 'telematics']`
- [x] `equipment` table has `unique (id, category)` added, and the `equipment_daily_logs` composite FK references it
- [x] Unique index on `(equipment_id, log_date)` makes the write idempotent; submitting the same day twice updates rather than duplicates
- [x] Index on `(log_date, equipment_id)` supports the gap report query
- [x] Check constraints reject: missing paired source, both readings absent, negative daily miles, readings outside 0..2M
- [x] Check constraints DO NOT reject: `start > yesterday.end` (soft warning only), future date (Zod only)
- [x] Integration test: the composite FK rejects a log for `category = 'mower_zero_turn'`; the unique index makes a second insert an update
- [x] Migration is transactional, and no seed data is inserted (table starts empty)
- [x] Crew screen shows the odometer banner after closing ANY stop, not only the last; banner is dismissible and does not block navigation — `shouldShowOdometerPrompt`, and `e2e/odometer.spec.ts` asserts the action bar stays HIT-TESTABLE under the panel via `elementFromPoint`, not merely visible
- [x] Prefill: start-of-day defaults to yesterday's end for the same truck — `< logDate` not `= yesterday`, so a crew that did not work Sunday prefills from Saturday
- [x] Form accepts start + end, or end only, or start only (all valid for partial logs); rejects submitting neither
- [x] The submission is queued in the offline outbox and replayed on reconnect, idempotently — required widening `OutboxEntry.visitId` to a discriminated `OutboxTarget`; see § Offline
- [x] Office gap report: "Trucks with no reading on [date]" lists equipment and flags `start < yesterday.end` — `src/db/queries/odometer-gaps.ts` + `odometer-gap-panel.tsx`, mounted on `/equipment`. Defaults to YESTERDAY, not today: today's readings are legitimately incomplete until the crews park, and a report showing every truck as missing at 2pm trains the office to ignore it
- [x] Derived crew: query joins to `crew_equipment_assignments` on date range and attributes miles to the crew who had the truck that day — both ends INCLUSIVE per the schema's own rule ("a machine handed over on the 14th worked the 14th for the new crew"). A `leftJoin`, so a machine with no assignment is still listed
- [x] Unit test: the derived-crew query handles the case where a truck has no assignment (Truck 2 in the seed) without failing — and `e2e/odometer-gaps.spec.ts` asserts Truck 2 is PRESENT with "no crew assigned", because the failure that mattered was not a crash but a silent omission from a report whose whole purpose is naming what is missing

## Explicitly out of scope

Geofencing/telematics writers (the `'telematics'` source value is reserved, not used), fuel purchases, shop-return odometer (third reading), per-visit mileage attribution, drive-time storage, corrections audit table, odometer photos, hour-meter extension (TURF-030, separable), and Start-timestamp odometer (this is end-of-day only).

Also out: requiring the reading, gating any workflow on it, validating day-to-day monotonicity as a hard constraint, or attributing miles when the assignment history is incomplete. All of those over-constrain realistic recordkeeping.

## Notes

### Why start + end, not just end

An end-only log is smaller and cheaper to enter. But `daily_miles = today.end − yesterday.end` means a missed day silently absorbs into the next reading, and the row gives no signal that it is wrong. With start prefilled, the foreman sees "112,340" and edits the last digit — a 6-digit visual diff, not 6-digit entry. And `today.start ≠ yesterday.end` becomes a detectable gap the office report can flag.

The cost is one extra nullable column and one extra check. The benefit is self-contained rows and detectable gaps. Worth it for tax records.

### Why no crew_id column now

Because `crew_equipment_assignments` already knows which crew had which truck on which date, and duplicating that as a mutable column creates two sources of truth that must reconcile. The query derives crew from the assignment table, so borrowed-truck miles attribute correctly by construction.

The LOSS: an unrecorded one-day swap (Crew A grabs Crew B's truck because theirs is in the shop) attributes wrong for that day. If that proves common, add a nullable override `crew_id` — but build the derived-crew query first, because that is the 95% case and it must not break when the override column is added.

### On TURF-030 and the generalisation

TURF-030 is hour-meter readings for equipment (skid steers, generators, anything with an engine-hour meter instead of an odometer). The roadmap and `equipment.ts:82-84` already commit that it is "the same shape as Slice 4 odometer readings". 

The table is named `equipment_daily_logs` not `odometer_logs`, and constrains `category in ('truck', 'skid_steer')` not `= 'truck'`, because both have daily mileage/hour logs. The columns `odometer_start_miles` stay named that way — hour meters get new columns `hour_meter_start` / `hour_meter_end` on the same table, or a renamed table if that proves cleaner. Either way, the TWO generalise better than THREE separate tables (trucks, skid steers, generators).

Flagged here so the TURF-030 implementer knows this table exists and is deliberately named to include them.

### On the missing Truck 2 assignment

Verified before writing this ticket: `EQ_F350` (Truck 2) is seeded in `equipment` with no row in `crew_equipment_assignments`. That is REALISTIC — a backup truck — and the derived-crew query must handle it without failing. The acceptance criteria require a test for this case.

Do not "fix" it by inventing an assignment. The gap is a realistic edge case, and the system must handle realistic cases, not only the happy path.

Related: TURF-059 (arrival/departure correction, also Slice 4), TURF-030 (hour-meter readings, same shape), TURF-020 (made labor hours auditable, same motivation as making mileage auditable), Slice 6 drive-time and fuel analysis (the consumers of accurate mileage).
