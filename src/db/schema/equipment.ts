import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { crews } from './crews'
import { divisions } from './divisions'
import { users } from './auth'

// Slice 2. Two tables: the editable equipment list, and the reassignment HISTORY that
// equipment right-sizing is computed from.
//
// The roadmap states the reason for the history explicitly — it exists to "compare
// before/after when testing whether a crew does better on a smaller or larger mower". That
// single sentence determines the shape of both tables:
//
//   * A `current_equipment_id` column on a crew CANNOT answer it. The question is asked in
//     April about a change made in June, so the assignment must be a row with a time range,
//     not a mutable pointer that forgets.
//   * The comparison is dimensional, not nominal. "Did crew 2 improve after the 52-inch
//     stander" is a query over deck width and machine class, so those are COLUMNS
//     (`deck_width_inches`, `category`) rather than facts buried in a free-text name.
//
// The Slice 6 query this exists to make possible, in full, so that a later reader can check
// the schema against it rather than guess:
//
//   select e.category, e.deck_width_inches,
//          sum(v.labor_hours) / (sum(p.turf_area_sqft) / 1000.0) as hours_per_1000_sqft
//     from visits v
//     join properties p on p.id = v.property_id
//     join crew_equipment_assignments a
//       on a.crew_id = v.crew_id
//      and v.scheduled_date >= a.assigned_on
//      and (a.released_on is null or v.scheduled_date <= a.released_on)
//     join equipment e on e.id = a.equipment_id
//    where v.crew_id = $1 and v.service_type = 'mowing' and v.status = 'complete'
//    group by 1, 2
//
// THE JOIN IS ON `crew_id`, NOT ON THE LABEL, since TURF-031. It used to read
// `a.crew = v.assigned_crew`, and that string equality was the single most expensive place the
// old model could fail: a rename or a two-space typo on either side dropped rows from this join
// SILENTLY, and the number that came out was still a plausible hours-per-1000-sqft figure — just
// computed over half the season. A dropped row in the report that decides which mower to buy is
// worse than an error.
//
// That join is why the range columns are `date` and not `timestamptz`: they are compared
// against `visits.scheduled_date`, which is a `date` for the DST reasons given in visits.ts.
// A reassignment happens at the shop in the morning and the unit of analysis is a work day,
// so a day-grained range is the honest precision. Mixing the two types here would force a
// cast on the hottest join in the analysis and quietly shift rows across midnight.

// RIGHT-SIZING SHIPS WITH NO COST NUMBER AT ALL — read this before adding one back.
//
// The entire insight is `hours_per_1000_sqft` grouped by `category` and `deck_width_inches`
// (the query above). Every input to it is data crews already produce: labor hours, turf area,
// which class of machine was on the route. If the report says the 61" is 18% faster on the
// routes it physically fits, the owner already knows what a 61" costs to run — he signed the
// check. Give him the speed number and the trailer-fit constraint and stay out of it.
//
// This is why `hourly_ownership_cost_micros` was removed rather than kept as "nullable, fill
// it in later" (green-thumb, 2026-08-21). A small operator cannot produce that number:
// maintenance is one lump "repairs and maintenance" line on the Schedule C, and HOURS OF USE
// is unknowable on the machines that lack a meter — trimmer, blower, trailer, plow, V-box,
// leaf loader all have none, and where a meter exists nobody reads it. So the stored value
// would be (remembered price ÷ guessed life ÷ guessed hours) + a fuel guess, whose error is
// SYSTEMATIC and one-directional: operators consistently underprice their own equipment wear
// (docs/domain-rules.md). A 2-3x error in the cost term flips the conclusion, and a guess
// stored as an exact integer in microdollars and rendered to the penny launders itself into
// an authority — the owner trusts the report over his gut, and his gut was better.
//
// `purchase_price_micros` and `purchase_date` stay: both are facts he genuinely has. A report
// may compute a crude annualized cost at READ time, where its roughness stays visible.
// TURF-030 is now about MEASURING hours (hour-meter readings, same shape as Slice 4 odometer
// readings) — once hours are measured, cost per hour has a true denominator and can come back.

// A machine class, not a model name. Right-sizing compares within a class ("stander vs.
// zero-turn"), and the field screens filter by it. Editable list rows would make this a
// second `divisions`-style table; an enum is correct because the classes are a property of
// the trade rather than of this business, and a new class is a migration once every few
// years, not an operator task.
//
// SPLIT ON SEASON AND PURPOSE, NOT ON FORM FACTOR. `blower` is a LEAF blower (backpack or
// wheeled walk-behind — same class, ~$400-900) and `snow_blower` is a two-stage or a
// skid/tractor-mounted unit (~$2,500). The seed contains both ('backpack blower' on a mow,
// 'walk-behind blower' on a snow visit alongside the V-plow and V-box) and one value cannot
// hold them: "walk-behind blower" is genuinely ambiguous in the trade, since a wheeled leaf
// blower is also a walk-behind. Season/purpose disambiguates it; form factor does not.
//
// THERE IS NO `plow_truck`. An operator says "Truck 3", not "the plow truck" — the same F-250
// pulls the mulch trailer in May and hauls the leaf loader in October, so baking the front-end
// attachment into the class means picking one lie for eight months a year. A truck is a
// `truck`; the blade is a `plow` row whose `parent_equipment_id` points at the truck it is
// currently mounted on.
//
// THERE IS NO `hand_tool`. Nobody tracks a rake as an asset with a purchase price, a status
// lifecycle and an assignment history. What would actually happen is someone types
// "rakes (6)" into it and the equipment list quietly becomes a shop inventory nobody asked
// for, diluting every picker and every grouped view. `other` catches genuine oddballs.
// Hedge trimmer / chainsaw / pole saw get `cutting_tool` instead — they have real purchase
// prices and real breakdowns, and they must not sit in the same bucket as a rake.
//
// The ORDER of the values is load-bearing: `equipment_list_idx` sorts the default grouped
// view by `category`, and Postgres orders an enum by declaration position, not alphabetically.
// So they are declared in the order an operator would want to read them — mowing, lawn hand
// gear, snow, carriers, specialty, everything else — and a value inserted later should be
// inserted in its group, not appended.
export const equipmentCategory = pgEnum('equipment_category', [
  // Mowing. All four are distinct machines the operator names differently and reaches for on
  // different properties ("the Z", "the stander", "the walk"/"the hydro", "the 21"). Merging
  // walk-behind into push would be the mistake: a 48" self-propelled commercial hydro is not
  // a 21", and docs/domain-rules.md §6 carries "steep slope in back — use push mower, not
  // rider" verbatim. The slope machine and the gate machine are different machines.
  'mower_zero_turn',
  'mower_stander',
  'mower_walk_behind',
  'mower_push',

  // Lawn gear.
  'trimmer',
  'edger',
  'blower', // LEAF blower — backpack or wheeled walk-behind.
  'cutting_tool', // Hedge trimmer, chainsaw, pole saw.
  'aerator',
  'dethatcher',
  'sprayer',
  'spreader', // Walk-behind broadcast spreader (~$400): sidewalk ice melt in January, and
  // the fertilizer spreader in June. NOT a V-box — see `salt_spreader`.
  'leaf_loader', // Truck/trailer-mounted vacuum, $3-6k with real downtime. It was living in
  // `other`, which meant "did the loader pay for itself" could not be asked.

  // Snow. Attachments here are their own rows with their own parents (see
  // `parent_equipment_id`): each has its own purchase price and its own breakdowns.
  'plow', // The blade itself. $7-9k installed.
  'snow_pusher', // Pusher box for the skid steer or loader.
  'salt_spreader', // A hopper spreader — the seed's '2 yd V-box' is the correct trade term.
  // 2 yards, $5-7k, lives in a truck bed. A different machine from `spreader`.
  'snow_blower', // Two-stage walk-behind, or skid/tractor-mounted.

  // Carriers — the things everything else rides on, and therefore the things that get
  // assigned to a crew.
  'truck',
  'trailer',
  'skid_steer',

  'other',
])

/**
 * Lifecycle, not an `is_active` boolean — the four states are operationally different and the
 * operator acts on the difference:
 *
 *  - `active`     — in service, may be assigned.
 *  - `in_repair`  — temporarily out. The crew that had it needs a substitute TODAY, and the
 *                   downtime is the thing that justifies replacing the machine. Collapsing
 *                   this into `sold`/`retired` would make a two-day dealer visit look like a
 *                   permanent disposal in the right-sizing history.
 *  - `sold`       — disposed of for money. Relevant to cost-recovery, and it is a different
 *                   fact from a machine sitting in the back of the shop.
 *  - `retired`    — kept but no longer used (scrap, parts, backup).
 *
 * `in_repair` is the state a boolean would have lost, and it is the one the office looks at
 * most often in July.
 */
export const equipmentStatus = pgEnum('equipment_status', [
  'active',
  'in_repair',
  'sold',
  'retired',
])

export const equipment = pgTable(
  'equipment',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // What the crew calls it over the radio ("the 52 stander", "Truck 3"). This is the
    // identifier a human uses, so it is required and unique; make/model/serial below are the
    // paperwork identity and are all optional because nobody has the serial to hand when they
    // are adding a trimmer to the list at 6am.
    name: text('name').notNull(),

    category: equipmentCategory('category').notNull(),

    /**
     * WHAT THIS MACHINE IS ATTACHED TO OR RIDES ON. Null for anything free-standing.
     *
     * Two problems, one mechanism:
     *
     *  1. ATTACHMENTS. The 9' V-plow is its own row, and `parent_equipment_id` says which
     *     truck it is mounted on right now. It needs its own row because it has its own money
     *     ($7-9k installed, a separate purchase decision) and its own failures — cutting
     *     edges, hoses, solenoids, a snapped trip spring. At 3am "the plow is broken" and
     *     "the truck is broken" are different problems, and `status = 'in_repair'` is
     *     worthless if it cannot say which. It also physically moves between trucks
     *     mid-season: when a truck goes down, its blade goes onto the backup.
     *
     *  2. GEAR-TO-CREW. Equipment does not get carried to a crew from a wall hook at 6am —
     *     that is how you reach the third property with no trimmer. The 52" Toro, two
     *     trimmers, a backpack blower and the gas cans live on Crew A's TRAILER, loaded once
     *     in March. So gear points at its carrier, the carrier is assigned to a crew in
     *     `crew_equipment_assignments`, and "what is Crew A running" is one join. This is
     *     also what makes snow work, because snow gear lives on a TRUCK, not a trailer, and
     *     the truck goes to a driver.
     *
     * THE GOVERNING RULE, and it is what keeps this from becoming a shop-inventory system:
     * model an attachment as its own row when it has its own purchase price AND its own
     * breakdowns. Plow yes. V-box yes. Pusher box yes. The standard bucket that came with the
     * skid steer, the forks, a trimmer guard — no. Those are part of the machine.
     *
     * `set null`, chosen deliberately and NOT `cascade`: deleting a truck must not silently
     * delete the $8,000 plow's row and with it the history of the nights it pushed. It is
     * also not `restrict`, because that would make the truck undeletable while any blade has
     * ever pointed at it, and `deleted_at` (not DELETE) is the real disposal path anyway —
     * so `restrict` would only ever fire on the mistaken-row cleanup this column should not
     * be blocking. An orphaned attachment with a null parent reads correctly: "the plow is on
     * a stand in the shop", which is a true state for eight months of the year.
     */
    parentEquipmentId: uuid('parent_equipment_id').references(
      (): import('drizzle-orm/pg-core').AnyPgColumn => equipment.id,
      { onDelete: 'set null', onUpdate: 'cascade' },
    ),

    // Nullable and `restrict` for the same reason as visits.division_id: a plow belongs to
    // Snow and a stander to Lawncare, but a pickup or a trailer belongs to no division, and
    // a division is retired rather than deleted so nothing should cascade from it.
    divisionId: uuid('division_id').references(() => divisions.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),

    status: equipmentStatus('status').notNull().default('active'),

    make: text('make'),
    model: text('model'),

    // Model year, not purchase year — a 2019 mower bought used in 2023 is a 2019 machine and
    // that is what a dealer, an insurer and a resale listing all ask for.
    year: integer('year'),

    serialNumber: text('serial_number'),

    /**
     * THE right-sizing dimension, and the reason this column is not just part of `name`.
     *
     * Cutting width in whole inches — 21, 36, 48, 52, 61, 72. Nobody quotes a fractional deck
     * and every spec sheet in the trade is an integer, so integer inches is exact rather than
     * a rounding of something finer.
     *
     * Null for anything without a deck (a trimmer, a truck). Deliberately NOT defaulted to 0:
     * zero would be averaged into a "mean deck width" the first time somebody writes that
     * report, and would read as a real measurement.
     */
    deckWidthInches: integer('deck_width_inches'),

    // Integer microdollars (src/lib/money.ts), never cents and never float. Nullable because
    // the owner will genuinely not remember what a six-year-old trimmer cost, and an equipment
    // list that refuses to accept the trimmer is an equipment list nobody keeps up to date.
    purchasePriceMicros: bigint('purchase_price_micros', { mode: 'bigint' }),

    // A calendar date, not an instant: the answer is "March 2024", never 14:05Z.
    purchaseDate: date('purchase_date'),

    // There is deliberately NO `hourly_ownership_cost_micros` here. See the long note above
    // `equipmentCategory` for why, and TURF-030 for what replaces it (measure hours first).

    notes: text('notes'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete, and it is NOT a duplicate of `status`. `status = 'retired'` means "this
    // machine existed and we stopped using it", which is history the right-sizing query must
    // still be able to join to. `deleted_at` means "this row was a mistake" (a duplicate
    // entry, a typo'd second copy of the same mower). Conflating them would either delete
    // real history or leave junk rows in every picker.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // Case-insensitive uniqueness among live rows, for the same reason as divisions: "52
    // Stander" and "52 stander" are one machine to the operator, and two rows would split its
    // hours across both and make the before/after comparison meaningless. Partial on
    // `deleted_at is null` so a deleted typo does not permanently reserve the good name.
    uniqueIndex('equipment_name_unique_ci')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),

    // Serves the equipment list screen, which is the whole of the Slice 2 requirement:
    // select … from equipment where deleted_at is null and status = $1 order by category, name
    // — and, with the leading column only, the "everything, grouped by class" default view.
    index('equipment_list_idx').on(t.deletedAt, t.status, t.category, t.name),

    // FK index. Serves: … where division_id = $1 and deleted_at is null (the Snow-only
    // equipment picker on a plow visit). Partial because a truck or trailer has no division
    // and those rows can never satisfy the query.
    index('equipment_division_idx')
      .on(t.divisionId, t.deletedAt)
      .where(sql`${t.divisionId} is not null`),

    // Serves the right-sizing grouping in the header comment:
    // … where category in ('mower_zero_turn','mower_stander') order by deck_width_inches.
    // Partial — only mowers have a deck, so a full index would be mostly nulls and pure
    // write cost on every trimmer.
    index('equipment_deck_width_idx')
      .on(t.category, t.deckWidthInches)
      .where(sql`${t.deckWidthInches} is not null`),

    // FK index. Serves the two questions the column exists for:
    //   … where parent_equipment_id = $1 and deleted_at is null
    // — "what is on Crew A's trailer" (the load list) and "what is mounted on Truck 1"
    // (the 3am question). Partial because most rows are free-standing and could never match.
    index('equipment_parent_idx')
      .on(t.parentEquipmentId, t.deletedAt)
      .where(sql`${t.parentEquipmentId} is not null`),

    check('equipment_name_not_blank', sql`length(btrim(${t.name})) > 0`),

    // A row cannot be its own parent — the one-step cycle, which is also the only one a UI
    // can plausibly produce (someone picks the machine they are editing out of the carrier
    // dropdown). LIMIT, STATED RATHER THAN IMPLIED: a check constraint is per-row and CANNOT
    // see a longer cycle. A → B → A, or a three-machine loop, will still be accepted by the
    // database. Preventing those needs either a recursive trigger or an application-side walk
    // before write, and neither is built. In practice the hierarchy is one level deep
    // (attachment → carrier) and nothing reads it recursively, so a longer cycle is currently
    // unreachable rather than guarded. If nesting ever goes two deep — a pusher box on a skid
    // steer on a trailer — add the walk in `conduit`'s validation at that point.
    check(
      'equipment_no_self_parent',
      sql`${t.parentEquipmentId} is null or ${t.parentEquipmentId} <> ${t.id}`,
    ),

    // A deck only exists on a mower. A 52-inch pickup truck is a data-entry error that would
    // land in the middle of the right-sizing report, where it is very hard to spot.
    check(
      'equipment_deck_width_mowers_only',
      sql`${t.deckWidthInches} is null
          or (${t.category} in ('mower_zero_turn', 'mower_stander', 'mower_walk_behind', 'mower_push')
              and ${t.deckWidthInches} between 12 and 200)`,
    ),

    // 1900 rather than a tighter floor: antique tractors are real in this trade. The upper
    // bound is generous because model years run ahead of the calendar.
    check('equipment_year_plausible', sql`${t.year} is null or ${t.year} between 1900 and 2100`),

    // Money is unsigned on an asset record; a credit belongs on a purchase document.
    check(
      'equipment_purchase_price_non_negative',
      sql`${t.purchasePriceMicros} is null or ${t.purchasePriceMicros} >= 0`,
    ),

    /**
     * COMPOSITE UNIQUE CONSTRAINT required by `equipment_daily_logs_equipment_fk`.
     *
     * The daily logs table carries a denormalised `equipment_category` column pinned by a composite FK
     * `(equipment_id, equipment_category) → equipment(id, category)`. That FK requires a unique constraint
     * on the target columns to exist first — the same trick `visits_crew_fk` uses to enforce a join
     * condition that references cannot express alone. Added for TURF-060.
     */
    unique('equipment_id_category_unique').on(t.id, t.category),
  ],
)

/**
 * The reassignment history. APPEND-A-ROW, CLOSE-A-ROW — never update in place.
 *
 * One row is "crew X had machine Y from date A to date B (null = still has it)". The current
 * assignment is not a separate concept: it is the row whose `released_on` is null, which is
 * why there is no `is_current` flag to drift out of agreement with the dates.
 *
 * THE RULE FOR CLOSING A ROW, and it is the whole rule: **close an assignment when the machine
 * physically moves.** No season logic anywhere — not in this table, not in a query, not in a
 * cron job.
 *
 * What ends in spring is "the plow was mounted on Truck 3": the blade comes off and goes on a
 * stand, a real event on a real date, so that row closes. But "Truck 3 belongs to Crew A" does
 * NOT end — that F-250 pulls the mulch trailer in May. Write the rule as "close assignments at
 * season end" and you also close the truck, the trailer and the snowblower, and then "what am I
 * on today" returns nothing for a crew for six months and the field screen looks broken.
 *
 * The resulting April-November gap in a PLOW's history is not a hole, it is the most useful
 * thing in the table: "we owned an $8,000 V-plow, it was mounted 19 weeks and pushed 14 nights"
 * is a real capital-allocation conversation, and it exists only because the row closed on the
 * day the blade came off.
 *
 * CREW IS TEXT, matching `visits.assigned_crew` and `visit_crew_assists.assisting_crew`
 * exactly. There is still no `crews` table — Slice 1 deferred it (visits.ts) and promoting it
 * means migrating three columns at once plus `users.assigned_crew`, which is a change to files
 * this slice does not own. Using text here keeps that promotion a single coordinated migration
 * instead of two half-migrations, and keeps the join in the header comment working TODAY.
 * Ticketed as TURF-031 rather than left implicit.
 */
export const crewEquipmentAssignments = pgTable(
  'crew_equipment_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `restrict`: this row is the evidence behind a right-sizing decision. Deleting the mower
    // must not erase the record that crew 2 ran it for two months — that is exactly the
    // before/after the table exists to hold. Sold machines are `status = 'sold'`, not deletes.
    equipmentId: uuid('equipment_id')
      .notNull()
      .references(() => equipment.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // TURF-031. `restrict` because this row is the evidence behind a right-sizing decision, and
    // NOT NULL because an assignment with no crew assigns the machine to nobody.
    crewId: uuid('crew_id')
      .notNull()
      .references(() => crews.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // The name, denormalised and pinned by `crew_equipment_assignments_crew_fk` below. Kept for
    // the same reason as on visits: it costs nothing, it cannot drift, and dropping it would push
    // this migration into files this ticket does not own. TURF-033 writes `crew_id`.
    crew: text('crew').notNull(),

    // Inclusive on both ends, and `date` to join cleanly against visits.scheduled_date (see
    // the header comment). A machine handed over on the 14th worked the 14th for the new crew.
    assignedOn: date('assigned_on').notNull(),

    // Null means "current". The open row is the assignment; closing it is what makes the
    // history a history.
    releasedOn: date('released_on'),

    /**
     * Why the machine moved — and this is the column that makes the roadmap's stated purpose
     * legible a year later. "Trial: comparing 52 stander against the 61 ZTR on the Cedar
     * Ridge route" turns an otherwise anonymous date boundary into a labelled experiment, so
     * the Slice 6 report can say which before/after was deliberate and which was just the
     * 61 being in the shop. Free text on purpose: the reasons are narrative, and an enum
     * would collapse the useful half of them into `other`.
     */
    reason: text('reason'),

    // Nullable: the seed and any back-filled paper history have no actor. `set null` on
    // delete, because a departed employee's row must not take the assignment history with it
    // — though users are disabled (`users.disabled_at`), not deleted.
    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // FK index, and serves the per-machine history on equipment detail:
    // … where equipment_id = $1 order by assigned_on desc.
    index('crew_equipment_assignments_equipment_idx').on(t.equipmentId, t.assignedOn.desc()),

    /**
     * The right-sizing join. Serves:
     *   … where crew = $1 and assigned_on <= $2 and (released_on is null or released_on >= $2)
     * i.e. "what was crew 2 running on 2026-06-14", evaluated once per visit-date bucket in
     * the Slice 6 report, and also "what am I on today" on the crew screen.
     *
     * (crew_id, assigned_on, released_on) rather than (crew_id, assigned_on): the third column
     * lets the range predicate be satisfied from the index without a heap fetch per candidate
     * row, and the history grows a row per crew per machine change — a few hundred over years, so
     * the index stays small enough that this is the whole query.
     *
     * LEADS ON `crew_id` since TURF-031, so it serves the join in the header comment as written.
     * A label-led index would have quietly stopped serving it the moment the join moved to the id.
     */
    index('crew_equipment_assignments_crew_range_idx').on(t.crewId, t.assignedOn, t.releasedOn),

    // The composite FK — see the long note on `visits_crew_fk` in visits.ts.
    foreignKey({
      name: 'crew_equipment_assignments_crew_fk',
      columns: [t.crewId, t.crew],
      foreignColumns: [crews.id, crews.name],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    /**
     * AT MOST ONE OPEN ASSIGNMENT PER MACHINE. A mower in two crews' trailers at once is
     * physically impossible, and the failure it causes is silent rather than loud: the
     * right-sizing join would match both crews for the overlapping dates and double-count
     * every visit in the period, which is precisely the number the report exists to produce.
     *
     * Deliberately NOT a full non-overlap guarantee. That would be
     * `exclude using gist (equipment_id with =, daterange(assigned_on, released_on, '[]') with &&)`,
     * which needs the `btree_gist` extension — a hosting dependency the portability budget
     * would have to accept on every Postgres we ever run on (CLAUDE.md), for a class of error
     * that can only be introduced by back-dating a closed row by hand. The open-row uniqueness
     * covers every path the app itself can take, at zero portability cost. If bulk historical
     * back-entry ever ships, revisit it there.
     */
    uniqueIndex('crew_equipment_assignments_one_open_per_equipment')
      .on(t.equipmentId)
      .where(sql`${t.releasedOn} is null`),

    check('crew_equipment_assignments_crew_not_blank', sql`length(btrim(${t.crew})) > 0`),

    // A release before the handover is always a typo, and it produces a range that matches no
    // visit at all — so the machine silently disappears from the analysis rather than erroring.
    check(
      'crew_equipment_assignments_range_ordered',
      sql`${t.releasedOn} is null or ${t.releasedOn} >= ${t.assignedOn}`,
    ),
  ],
)
