import type { InferInsertModel } from 'drizzle-orm'

import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { dollarsToMicros, type Micros } from '@/lib/money'

import { CREW_A, CREW_B, crewIdFor, DIVISION_LANDSCAPE, DIVISION_LAWNCARE, DIVISION_SNOW, USER_OFFICE } from './accounts'
import { addDays } from './calendar'
import { MOW_CADENCE_END, TODAY } from './data'
import { seedId } from './ids'

// Slice 2 seed — the equipment list, and a reassignment history that actually demonstrates the
// thing the history exists for.
//
// NAMES MATCH THE `visits.equipment_used` TEXT ALREADY IN ./data.ts ('52" Toro', '60" Scag',
// '36" walk-behind', '9\' V-plow', '8\' straight blade', '2 yd V-box', 'Walk-behind blower',
// 'Leaf loader'). That is deliberate: `equipment_used` is still TEXT and no FK is being
// invented for it in this slice (see TURF-029). Keeping the names identical means the day the
// FK lands, the backfill is a name match against real rows rather than a guess, and in the
// meantime the office screens read the same vocabulary in both places.
//
// THE DEMO STORY, and it is the roadmap's own example: Crew A mowed on a 36" walk-behind through
// the spring, and on 2026-06-01 the owner moved them onto the 52" Toro to find out whether the
// bigger deck was worth it. That is one closed assignment row and one open one, on the same
// crew, with the reason recorded — so the Slice 6 before/after query has a real boundary to
// split on, and a hiring manager reading the seed sees why the table has time ranges.
//
// TWO THINGS THIS SEED DELIBERATELY DOES NOT DO:
//
//  1. NO PER-CREW ASSIGNMENT ROWS FOR TRIMMERS AND BLOWERS. A row asserting "this specific
//     Stihl FS 91 belonged to Crew A from 2026-03-20 to 2026-11-15" is a claim the owner could
//     not confirm and would never make. It costs nothing to write, but it teaches the UI to
//     demand data nobody has, and a trade-literate reader spots it immediately as invented.
//     Hand gear reaches a crew by living on that crew's TRAILER — so it carries a
//     `parentEquipmentId` (a fact: it is on the trailer) and no assignment row (a claim about
//     dates it cannot support). Carriers, mowers and money-bearing attachments get assignments.
//
//  2. NO UNIFORM SEASON-END DATE. Real dismounts run late March to mid-April — an operator
//     pulls plows when he is confident, not on a date, and usually leaves one truck bladed to
//     mid-April as insurance. Mounts are mid-to-late October, before the first event. One
//     shared 2026-03-15 across every snow row reads as generated, which in a portfolio piece
//     is worse than reading as arbitrary.
//
// NO `hourlyOwnershipCostMicros` ANYWHERE, because the column is gone (see the long note above
// `equipmentCategory` in the schema). Purchase price and purchase date are seeded, because
// those are facts the owner genuinely has.
//
// ROW ORDER IS LOAD-BEARING: carriers are declared before the gear that points at them, so a
// row-at-a-time insert satisfies `equipment.parent_equipment_id` without deferring the FK.

type EquipmentRow = InferInsertModel<typeof equipment>
type AssignmentRow = InferInsertModel<typeof crewEquipmentAssignments>

/** Throws rather than returning null — an unparseable literal here is a bug in this file. */
function dollars(amount: string): Micros {
  const micros = dollarsToMicros(amount)
  if (micros === null) throw new Error(`Unparseable seed amount: ${amount}`)
  return micros
}

const EQ_SCAG_60 = seedId('equipment', 'scag-60')
const EQ_TORO_52 = seedId('equipment', 'toro-52')
const EQ_WALK_36 = seedId('equipment', 'walk-behind-36')
const EQ_TRIMMER_A = seedId('equipment', 'stihl-trimmer-a')
const EQ_BLOWER_A = seedId('equipment', 'backpack-blower-a')
const EQ_F250 = seedId('equipment', 'f250')
const EQ_F350 = seedId('equipment', 'f350')
const EQ_STRAIGHT_BLADE_8 = seedId('equipment', 'straight-blade-8')
const EQ_VPLOW_9 = seedId('equipment', 'v-plow-9')
const EQ_VBOX = seedId('equipment', 'v-box-spreader')
const EQ_SNOW_BLOWER = seedId('equipment', 'snow-blower-walk-behind')
const EQ_WALK_SPREADER = seedId('equipment', 'walk-behind-spreader')
const EQ_MOW_TRAILER = seedId('equipment', 'mowing-trailer')
const EQ_DUMP_TRAILER = seedId('equipment', 'dump-trailer')
const EQ_SKID_STEER = seedId('equipment', 'skid-steer')
const EQ_LEAF_LOADER = seedId('equipment', 'leaf-loader')

export const equipmentRows: EquipmentRow[] = [
  // ---- Carriers. Everything else rides on one of these, and these are what get assigned. ----
  {
    id: EQ_F250,
    name: 'Truck 1 (F-250)',
    category: 'truck',
    // No division, and this is the whole argument against a `plow_truck` category: this truck
    // pulls the mowing trailer in July and wears the 8' straight blade in January. Baking the
    // January attachment into its class would be a lie for eight months of the year.
    divisionId: null,
    status: 'active',
    make: 'Ford',
    model: 'F-250 XL',
    year: 2020,
    purchasePriceMicros: dollars('38900.00'),
    purchaseDate: '2020-09-14',
  },
  {
    id: EQ_F350,
    name: 'Truck 2 (F-350)',
    category: 'truck',
    divisionId: null,
    status: 'active',
    make: 'Ford',
    model: 'F-350 XL',
    year: 2022,
    purchasePriceMicros: dollars('52400.00'),
    purchaseDate: '2022-08-02',
    notes: 'The V-box truck in winter — heavier rear axle, it is the one that can carry 2 yards wet.',
  },
  {
    id: EQ_MOW_TRAILER,
    name: 'Mowing trailer',
    category: 'trailer',
    divisionId: DIVISION_LAWNCARE,
    status: 'active',
    make: 'Carry-On',
    model: '7x16 open',
    year: 2021,
    purchasePriceMicros: dollars('4200.00'),
    purchaseDate: '2021-04-02',
    notes: "Crew A's trailer. Loaded once in March and it stays loaded.",
  },
  {
    id: EQ_DUMP_TRAILER,
    name: 'Dump trailer',
    category: 'trailer',
    divisionId: DIVISION_LANDSCAPE,
    status: 'active',
    make: 'Big Tex',
    model: '14LP',
    year: 2021,
    purchasePriceMicros: dollars('9750.00'),
    purchaseDate: '2021-03-30',
  },

  // ---- Mowers. Four classes, four machines the operator names differently and reaches for on
  // different properties. The 36" is the gate machine; nothing ride-on fits Cedar Ridge. ----
  {
    id: EQ_SCAG_60,
    name: '60" Scag',
    category: 'mower_zero_turn',
    divisionId: DIVISION_LAWNCARE,
    status: 'active',
    make: 'Scag',
    model: 'Turf Tiger II',
    year: 2022,
    deckWidthInches: 60,
    purchasePriceMicros: dollars('13850.00'),
    purchaseDate: '2022-04-08',
  },
  {
    id: EQ_TORO_52,
    name: '52" Toro',
    category: 'mower_stander',
    // On Crew A's trailer — which is HOW it reaches Crew A. It also has a crew assignment row
    // below, because which MOWER a crew ran is the one thing the right-sizing report reads.
    parentEquipmentId: EQ_MOW_TRAILER,
    divisionId: DIVISION_LAWNCARE,
    status: 'active',
    make: 'Toro',
    model: 'GrandStand 52',
    year: 2024,
    deckWidthInches: 52,
    purchasePriceMicros: dollars('11200.00'),
    purchaseDate: '2024-03-19',
    notes: 'Bought to test a stander against the walk-behind on tighter residential lots.',
  },
  {
    id: EQ_WALK_36,
    name: '36" walk-behind',
    category: 'mower_walk_behind',
    parentEquipmentId: EQ_MOW_TRAILER,
    divisionId: DIVISION_LAWNCARE,
    // The machine the 52" stander replaced on Crew A's route. Kept, not disposed of: it is
    // still the only mower that fits the Cedar Ridge back gates.
    status: 'active',
    make: 'Exmark',
    model: 'Metro 36',
    year: 2019,
    deckWidthInches: 36,
    purchasePriceMicros: dollars('4650.00'),
    purchaseDate: '2019-05-02',
  },

  // ---- Lawn gear. Parented to the trailer it lives on; NO assignment rows (see header). ----
  {
    id: EQ_TRIMMER_A,
    name: 'Stihl trimmer',
    category: 'trimmer',
    parentEquipmentId: EQ_MOW_TRAILER,
    divisionId: DIVISION_LAWNCARE,
    status: 'active',
    make: 'Stihl',
    model: 'FS 91 R',
    year: 2023,
    purchasePriceMicros: dollars('389.00'),
    purchaseDate: '2023-04-11',
  },
  {
    id: EQ_BLOWER_A,
    name: 'Backpack blower',
    // A LEAF blower — a $549 BR 600. Distinct from 'Walk-behind blower' below, which is a
    // $2,399 two-stage snow machine. One enum value could not have held both honestly.
    category: 'blower',
    parentEquipmentId: EQ_MOW_TRAILER,
    divisionId: DIVISION_LAWNCARE,
    // In the shop for a carburetor rebuild — the state an is_active boolean could not express,
    // and the one the office looks at most in July.
    status: 'in_repair',
    make: 'Stihl',
    model: 'BR 600',
    year: 2021,
    purchasePriceMicros: dollars('549.00'),
    purchaseDate: '2021-06-23',
  },
  {
    id: EQ_WALK_SPREADER,
    name: 'Walk-behind spreader',
    // ~$400, and a DIFFERENT MACHINE from the V-box: ice melt on sidewalks in January, and the
    // fertilizer spreader in June. That dual use is exactly why it carries no division.
    category: 'spreader',
    divisionId: null,
    status: 'active',
    make: 'Lesco',
    model: '80 lb broadcast',
    year: 2020,
    purchasePriceMicros: dollars('419.00'),
    purchaseDate: '2020-10-16',
  },
  {
    id: EQ_LEAF_LOADER,
    name: 'Leaf loader',
    // Had no home but `other` until this slice, which meant "did the loader pay for itself"
    // could not be asked at all — of a $3,100 machine that appears on two fall cleanups.
    category: 'leaf_loader',
    divisionId: DIVISION_LANDSCAPE,
    // Sold last spring. Still here, because the fall-cleanup visits that used it are history
    // the right-sizing join has to be able to reach.
    status: 'sold',
    make: 'Little Wonder',
    model: '8HP',
    year: 2015,
    purchasePriceMicros: dollars('3100.00'),
    purchaseDate: '2015-10-02',
    notes: 'Sold 2026-04 — the skid steer bucket does the same job faster.',
  },
  {
    id: EQ_SKID_STEER,
    name: 'Skid steer',
    category: 'skid_steer',
    divisionId: DIVISION_LANDSCAPE,
    status: 'active',
    make: 'Bobcat',
    model: 'S64',
    year: 2018,
    purchasePriceMicros: dollars('41500.00'),
    purchaseDate: '2018-08-21',
    // The standard bucket is deliberately NOT a row. It came with the machine, it has no
    // separate purchase price and it does not fail on its own — which is the whole test for
    // whether an attachment earns a row.
  },

  // ---- Snow. Each of these is its own row because each has its own money AND its own
  // failures. All are DISMOUNTED right now (it is August), so `parentEquipmentId` is null —
  // and that null is the truth: the blades are on stands in the shop. ----
  {
    id: EQ_STRAIGHT_BLADE_8,
    name: "8' straight blade",
    category: 'plow',
    parentEquipmentId: null,
    divisionId: DIVISION_SNOW,
    status: 'active',
    make: 'Western',
    model: 'Pro Plus 8',
    year: 2019,
    purchasePriceMicros: dollars('5200.00'),
    purchaseDate: '2019-10-30',
    notes: 'Goes on Truck 1. Cutting edge is about done — replace before the first event.',
  },
  {
    id: EQ_VPLOW_9,
    name: '9\' V-plow',
    // NOT a `plow_truck`. At 3am "the plow is broken" and "the truck is broken" are different
    // problems, and this row is what lets `in_repair` say which. It also moves between trucks:
    // when a truck goes down mid-season its blade goes onto the backup.
    category: 'plow',
    parentEquipmentId: null,
    divisionId: DIVISION_SNOW,
    status: 'active',
    make: 'Boss',
    model: 'DXT 9\'2"',
    year: 2023,
    purchasePriceMicros: dollars('8400.00'),
    purchaseDate: '2023-11-06',
  },
  {
    id: EQ_VBOX,
    name: '2 yd V-box',
    // A hopper spreader, $6,950, rides in Truck 2's bed. 'V-box' is the trade term.
    category: 'salt_spreader',
    parentEquipmentId: null,
    divisionId: DIVISION_SNOW,
    status: 'active',
    make: 'SnowEx',
    model: 'SP-8500',
    year: 2023,
    purchasePriceMicros: dollars('6950.00'),
    purchaseDate: '2023-11-06',
  },
  {
    id: EQ_SNOW_BLOWER,
    name: 'Walk-behind blower',
    // The name is genuinely ambiguous in the trade — a wheeled leaf blower is also a
    // walk-behind blower — which is precisely why the enum splits on season and purpose rather
    // than on form factor. This one is a two-stage snow machine.
    category: 'snow_blower',
    divisionId: DIVISION_SNOW,
    status: 'active',
    make: 'Toro',
    model: 'Power Max HD 828',
    year: 2021,
    purchasePriceMicros: dollars('2399.00'),
    purchaseDate: '2021-11-19',
    notes: 'Rides in Truck 2 for the apartment sidewalks and the loading dock steps.',
  },
]

// THE RULE, restated where the rows are actually written: CLOSE AN ASSIGNMENT WHEN THE MACHINE
// PHYSICALLY MOVES. No season logic. "The V-plow was on Truck 2" ends in spring, because the
// blade physically comes off. "Truck 1 belongs to Crew A" does NOT end, because that truck pulls
// the mowing trailer in May — close it at season end and "what am I on today" returns nothing
// for six months and the field screen looks broken.
/**
 * THE DAY CREW A MOVED FROM THE 36" TO THE 52" — relative to TODAY, like the mows it splits.
 *
 * It was the literal '2026-05-31'. The mowing history is clock-derived (weekly, ending TODAY), so as
 * the calendar rolled the fixed boundary slid toward the start of the history: by 2026-10-02 the 36"
 * had about three mows before it, under MIN_SAMPLE_FOR_RATE, and /costing silently dropped its
 * right-sizing sentence. Ten weeks back leaves both machines comfortably past the threshold on any
 * seed date. The row KEYS below still spell the original dates: they are stable identifiers, not
 * dates, and changing them would orphan rows on an already-seeded database.
 */
//
// Anchored to MOW_CADENCE_END rather than TODAY since the seed went seasonal: in snow season the mows
// stop at the end of October, and a swap ten weeks before a December TODAY would leave the 52" with
// too few mows after it for /costing to compare.
export const RIGHT_SIZING_SWAP_DATE = addDays(MOW_CADENCE_END, -7 * 10)

export const assignmentRows: AssignmentRow[] = [
  // THE RIGHT-SIZING EXPERIMENT. Two rows, one crew, one machine change, a labelled boundary.
  {
    id: seedId('crew-equipment', 'crew-a:walk-36:2026-04-06'),
    equipmentId: EQ_WALK_36,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: '2026-04-06',
    releasedOn: RIGHT_SIZING_SWAP_DATE,
    reason: 'Season start — Crew A on the 36" for the tight Cedar Ridge lots.',
    assignedByUserId: USER_OFFICE,
  },
  {
    id: seedId('crew-equipment', 'crew-a:toro-52:2026-06-01'),
    equipmentId: EQ_TORO_52,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: addDays(RIGHT_SIZING_SWAP_DATE, 1),
    releasedOn: null,
    reason:
      'Trial: does Crew A cut minutes-per-1000-sq-ft on the 52" stander vs. the 36" walk-behind? Compare Apr-May against Jun onward.',
    assignedByUserId: USER_OFFICE,
  },

  // Crew B has run the same 60" all season — the control side of the comparison.
  {
    id: seedId('crew-equipment', 'crew-b:scag-60:2026-04-06'),
    equipmentId: EQ_SCAG_60,
    crewId: crewIdFor(CREW_B),
    crew: CREW_B,
    assignedOn: '2026-04-06',
    releasedOn: null,
    reason: 'Season start — Crew B keeps the 60" for the HOA and commercial open turf.',
    assignedByUserId: USER_OFFICE,
  },

  // CARRIERS. These are what put gear in a crew's hands: the trimmer and the backpack blower are
  // on the mowing trailer (`parentEquipmentId`), and the trailer is here. No date claim about any
  // individual trimmer is invented anywhere — the owner could not confirm one.
  {
    id: seedId('crew-equipment', 'crew-a:mowing-trailer:2026-03-24'),
    equipmentId: EQ_MOW_TRAILER,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: '2026-03-24',
    releasedOn: null,
    reason: 'Loaded out for the season — trimmer, blower and gas cans stay on it.',
    assignedByUserId: USER_OFFICE,
  },
  {
    id: seedId('crew-equipment', 'crew-a:f250:2026-04-06'),
    equipmentId: EQ_F250,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: '2026-04-06',
    releasedOn: null,
    reason: null,
    assignedByUserId: USER_OFFICE,
  },
  {
    id: seedId('crew-equipment', 'crew-b:dump-trailer:2026-04-06'),
    equipmentId: EQ_DUMP_TRAILER,
    crewId: crewIdFor(CREW_B),
    crew: CREW_B,
    assignedOn: '2026-04-06',
    releasedOn: null,
    reason: null,
    assignedByUserId: USER_OFFICE,
  },

  // LAST WINTER'S SNOW ASSIGNMENTS, all closed — each on the day that blade or hopper actually
  // came off, which is why the dates are ragged rather than shared. The V-plow stayed on until
  // 2026-04-10 because one truck stays bladed into April as insurance; the straight blade came
  // off 3/27 once the ground was open; the V-box came out as soon as the last salt run was done.
  //
  // The resulting April-November gap in these rows is not a hole. It is the most useful thing in
  // the table: an $8,400 V-plow that was mounted 24 weeks and pushed a countable number of
  // nights is a real capital-allocation conversation, and it exists only because the row closed.
  {
    id: seedId('crew-equipment', 'crew-b:straight-blade:2025-11-08'),
    equipmentId: EQ_STRAIGHT_BLADE_8,
    crewId: crewIdFor(CREW_B),
    crew: CREW_B,
    assignedOn: '2025-11-08',
    releasedOn: '2026-03-27',
    reason: 'Mounted on Truck 1 for the winter. Off 3/27 — ground was open.',
    assignedByUserId: USER_OFFICE,
  },
  {
    id: seedId('crew-equipment', 'crew-a:v-plow:2025-10-22'),
    equipmentId: EQ_VPLOW_9,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: '2025-10-22',
    releasedOn: '2026-04-10',
    reason: 'Mounted on Truck 2 ahead of the first event. Left bladed into April as insurance.',
    assignedByUserId: USER_OFFICE,
  },
  {
    id: seedId('crew-equipment', 'crew-a:v-box:2025-10-22'),
    equipmentId: EQ_VBOX,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: '2025-10-22',
    releasedOn: '2026-03-19',
    reason: 'In Truck 2 for the season. Pulled 3/19 after the last salt run.',
    assignedByUserId: USER_OFFICE,
  },
  {
    id: seedId('crew-equipment', 'crew-a:snow-blower:2025-11-08'),
    equipmentId: EQ_SNOW_BLOWER,
    crewId: crewIdFor(CREW_A),
    crew: CREW_A,
    assignedOn: '2025-11-08',
    releasedOn: '2026-04-02',
    reason: 'Sidewalk machine for the apartment accounts.',
    assignedByUserId: USER_OFFICE,
  },
]

// ---------------------------------------------------------------------------
// Daily odometer readings (TURF-060)
// ---------------------------------------------------------------------------

// A SHORT RUN OF REAL READINGS FOR TRUCK 1, and every choice here is about not lying.
//
// THE TICKET ORIGINALLY SAID "NO SEED DATA", and its reasoning was sound: fabricating readings for
// all 71 seeded visits would make the office gap report show kept records that do not exist, so the
// owner looking at it on day 2 could not tell a bug from a real gap. That argument is respected
// rather than overridden — what changed is the SHAPE, not the honesty:
//
//  1. ONE TRUCK, NOT THE FLEET. Truck 1 (`EQ_F250`) has an open Crew A assignment, so its readings
//     derive to a crew. Truck 2 has NO open assignment — deliberately, a realistic backup truck —
//     and giving it readings would invent the assignment history the ticket says not to invent.
//     So Truck 2 stays empty, and the derived-crew query must handle it.
//
//  2. THE RUN STOPS BEFORE TODAY. The most recent row is YESTERDAY. This is the load-bearing part:
//     today's row is absent, so the crew screen opens with a real prefill and an empty end field —
//     the actual first-use state — and the office gap report honestly reports "no reading for Truck 1
//     today", which is TRUE. Seeding today would make both screens demo a state that never occurs.
//
//  3. SIX DAYS, NOT SIX MONTHS. Enough for a prefill, a plausible weekly pattern, and one visible
//     gap. Long enough to be a demo, short enough that nobody mistakes it for a tax record.
//
// THE NUMBERS ARE A WORKING WEEK, not a smooth ramp: 58 and 61 miles on full mowing days, 34 on a
// short one, and Sunday absent entirely because nobody worked. A perfectly even 50 miles a day would
// read as generated the moment a trade-literate person looked at it.
//
// THE GAP IS DELIBERATE. Between the 5-days-ago row and the 3-days-ago row, the start does NOT match
// the previous end — 112,131 to 112,171, so 40 unlogged miles: someone moved the truck on a day nobody
// recorded, which is the single most common thing that happens to a paper mileage log.
//
// WHAT IT DOES AND DOES NOT DEMONSTRATE, corrected after building the gap report against it. The
// discrepancy is FORWARDS, and the report deliberately does not flag that direction — unlogged miles
// are ordinary and not something the office can act on beyond noticing. The report flags only a start
// BELOW the previous end, which is physically impossible and therefore a transposed digit.
//
// So this seed exercises the report's `missing` case (Truck 2 and the skid steer have no readings at
// all) and NOT its `discontinuity` case. That is the honest trade: seeding a backwards reading would
// mean seeding a deliberate error into a tax record, and `odometer-gaps.test.ts` covers the
// discontinuity rule directly with no database at all. Stated here so nobody concludes from a clean
// report that the flag is broken.

type EquipmentDailyLogRow = InferInsertModel<typeof equipmentDailyLogs>

/** One reading, positioned relative to the day the seed runs. `TODAY` is clock-derived
 *  (src/db/seed/data.ts), so these must be too — a hardcoded date would drift out of the route's
 *  window the day after it was written. */
function truckLog(input: {
  daysAgo: number
  startMiles: number
  endMiles: number
  note?: string
}): EquipmentDailyLogRow {
  const logDate = addDays(TODAY, -input.daysAgo)
  return {
    /**
     * KEYED BY THE DATE, NOT BY `daysAgo` (corrected under TURF-064).
     *
     * It was `f250:${input.daysAgo}`, which is a STABLE id carrying a DRIFTING value — the worst of
     * both worlds, and it broke the seed outright on the second run across a date boundary:
     *
     *   duplicate key value violates unique constraint "equipment_daily_logs_equipment_date_unique"
     *
     * Because `id` never changed, the upsert tried to MOVE row `f250:6` from the 21st to the 22nd,
     * where row `f250:5` was already sitting. A unique index on `(equipment_id, log_date)` — the one
     * that makes the crew's write idempotent — refused, and the whole seed transaction aborted.
     *
     * Keying by the date makes the id drift WITH the value it carries, so a new anchor writes new rows
     * and the old ones become ordinary stale rows that `stale-ids.ts` can identify and remove. Same
     * shape as the visit keys, which is the pattern this file should have followed from the start.
     */
    id: seedId('equipment-daily-log', `f250:${logDate}`),
    equipmentId: EQ_F250,
    // WRITTEN EXPLICITLY, because the composite FK `(equipment_id, equipment_category)` demands the
    // pair and the CHECK only permits odometer-bearing categories. A seed that omitted it would fail
    // at insert rather than silently.
    equipmentCategory: 'truck',
    logDate,
    odometerStartMiles: input.startMiles,
    odometerStartSource: 'manual',
    odometerEndMiles: input.endMiles,
    odometerEndSource: 'manual',
    note: input.note ?? null,
    // The office user, not a crew member: these stand in for readings transcribed from the paper log
    // this feature replaces, which is who would have entered them.
    recordedByUserId: USER_OFFICE,
  }
}

export const equipmentDailyLogRows: EquipmentDailyLogRow[] = [
  // Oldest first, so the mileage reads forward down the file the way a paper log does.
  truckLog({ daysAgo: 6, startMiles: 112_012, endMiles: 112_070 }),
  truckLog({ daysAgo: 5, startMiles: 112_070, endMiles: 112_131 }),
  // THE GAP: 112,131 -> 112,171 is 40 miles nobody logged. Left in on purpose — see the note above.
  truckLog({
    daysAgo: 3,
    startMiles: 112_171,
    endMiles: 112_205,
    note: 'Short day — rained off after the Kestrel Ridge block.',
  }),
  truckLog({ daysAgo: 2, startMiles: 112_205, endMiles: 112_263 }),
  // YESTERDAY, the last row. Today is deliberately absent: it is what the crew screen prefills from
  // and what the gap report honestly reports as missing.
  truckLog({ daysAgo: 1, startMiles: 112_263, endMiles: 112_340 }),
]
