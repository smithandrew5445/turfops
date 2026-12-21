import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { customers } from './customers'

export const propertyType = pgEnum('property_type', [
  'residential',
  'commercial',
  'industrial',
  'municipal',
])

export const geocodeSource = pgEnum('geocode_source', ['census', 'manual'])

/**
 * WHAT IS PERMITTED INSTEAD on a no-salt property (TURF-028 (a), domain-rules § 6.1).
 *
 * `is_no_salt` alone forces a false choice — violate the flag, or leave sheet ice on a walk to a
 * front door — and that false choice is what generated the whole "what does a crew who cannot
 * comply do instead" problem. Customers refusing salt are protecting dog paws, a pet's stomach,
 * replanted beds, a well, or concrete under warranty; MOST of them accept an alternative, often
 * supplied themselves and left in the garage.
 *
 * An enum rather than free text because TURF-028 (d) has to compare what was APPLIED against what
 * was PERMITTED, and a match needs a fixed vocabulary. The free text keeps carrying the *why*.
 */
export const noSaltAlternative = pgEnum('no_salt_alternative', [
  // A true prohibition: traction material only, nothing spread that melts.
  'none',
  'sand_or_grit_ok',
  // The CMA / urea class — "pet safe" and "plant safe" are the customer's words for the same ask.
  'pet_safe_deicer_ok',
  // They keep their own product on site. The crew uses that, not what is on the truck.
  'customer_supplies_own',
])

// A property is the SERVICE LOCATION. Visits FK here, not to the customer, because routing
// needs to know where the work happened; the billing relationship is one level up (§5).
export const properties = pgTable(
  'properties',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `restrict`: deleting a customer must not silently take their service locations and
    // the visit history hanging off them. Customers are soft-deleted instead.
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // Optional operator shorthand ("Main St entrance", "pool area") — an HOA can have six
    // properties on one street and the street address alone doesn't identify them.
    label: text('label'),

    addressLine1: text('address_line1').notNull(),
    addressLine2: text('address_line2'),
    city: text('city').notNull(),
    state: text('state').notNull(),
    postalCode: text('postal_code').notNull(),

    // Coordinates are CACHED, populated once at creation from the US Census Geocoder, and
    // never recomputed on read: properties don't move, and per-request geocoding is the
    // largest avoidable cost in this system (CLAUDE.md § Cost rules). Nullable because a
    // rural or new-construction address can fail to geocode and must still be serviceable.
    // numeric, not double precision — exact round-trip, no drift on re-save.
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    geocodedAt: timestamp('geocoded_at', { withTimezone: true }),
    geocodeSource: geocodeSource('geocode_source'),

    type: propertyType('type').notNull().default('residential'),

    // "turf area" is the trade term (§7). Integer square feet — nobody measures a lawn to
    // a fraction of a foot, and it is used for mow-time estimates, not billing.
    turfAreaSqft: integer('turf_area_sqft'),

    // ESTIMATE only, for quoting and route planning. Actual duration is derived per visit
    // from arrival/departure; the wireframe's single "Mow time" conflated the two.
    estimatedServiceMinutes: integer('estimated_service_minutes'),

    // Deliberately NOT stored: "drive time from prior". It depends on route sequence, the
    // preceding stop, and traffic — so it is computed from lat/lng at route-planning time
    // (docs/domain-rules.md, Corrections §1).

    gateDetails: text('gate_details'),
    obstacles: text('obstacles'),
    slopeNotes: text('slope_notes'),
    parkingNotes: text('parking_notes'),

    // TURF-002. Free text with newlines preserved: this is the laminated card in the truck
    // and no enum can anticipate every site quirk. The flags below exist only so the
    // high-stakes ones can be surfaced first, not to structure the note itself.
    crewNotes: text('crew_notes'),

    requiresAccessCode: boolean('requires_access_code').notNull().default(false),
    hasAnimalWarning: boolean('has_animal_warning').notNull().default(false),

    // Salting a property whose owner refused salt is a liability event (pets, plantings), so this
    // is a column the field screen surfaces above the prose rather than a phrase buried in text.
    //
    // IT DOES NOT BLOCK ANYTHING. An earlier version of this comment said the field screen
    // "hard-blocks" on it; `green-thumb` declined that on 2026-08-22 (ADR-0016) — the declining
    // case is legitimate and safety-driven, freezing rain on a walk beats a perennial bed, and a
    // gate here would push the app off the snow route and take the liability timestamps with it.
    // The control belongs on the Complete/materials path, at the moment the spreader goes on
    // (TURF-028 (d)), not in front of Start.
    isNoSalt: boolean('is_no_salt').notNull().default(false),

    // What the customer WILL accept, when `is_no_salt` is set. Default `'none'` is the strict
    // reading, and it deliberately satisfies `properties_no_salt_alternative_needs_flag` for an
    // insert that sets no flags at all — a column default that its own check constraint forbids
    // makes the minimal insert impossible, which is the exact defect migration 0004 existed to fix
    // on `customers`.
    noSaltAlternative: noSaltAlternative('no_salt_alternative').notNull().default('none'),

    // WHERE SNOW MAY NOT BE PILED (TURF-037, domain-rules § 6.6): a septic field, a hydrant, a garage
    // door, a neighbour's sightline, turf that will be dead in April. The highest-liability snow note
    // in the trade, because unlike salt the damage is done by the FIRST push and cannot be undone.
    //
    // ONE NULLABLE TEXT COLUMN, NOT A BOOLEAN PLUS A NOTE. The flag IS the presence of text: a boolean
    // beside a free-text note can disagree with it (set with nothing to say where, or a "where" with
    // the flag off), and the "where" is the entire content — "not against the neighbour's fence on the
    // west side" is not closeable to a picker. Driveway markers and irrigation heads near the plow
    // line belong here too: the same push, the same failure, discovered in April.
    //
    // Like no-salt it DOES NOT GATE START (ADR-0016): the damage happens at the push, mid-visit, and
    // the driver on a snow night may be a subcontractor the app cannot name. Its value is in being
    // READ EARLY, on the route list, while the driver is still deciding where the pile goes.
    snowPileRestrictions: text('snow_pile_restrictions'),

    // Manual route sequencing instead of a routing API — see CLAUDE.md § Cost rules.
    routeSortOrder: integer('route_sort_order').notNull().default(0),

    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete: a property is the anchor for completed-visit and photo evidence.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // FK index. Serves: select … from properties where customer_id = $1 and deleted_at is
    // null order by label (the properties tab on customer detail, TURF-009).
    index('properties_customer_idx').on(t.customerId, t.deletedAt, t.label),

    // Serves: … where deleted_at is null order by city, address_line1
    // (the master address list, TURF-006/Slice 2).
    index('properties_address_idx').on(t.deletedAt, t.city, t.addressLine1),

    // Serves: … where is_active and deleted_at is null order by route_sort_order
    // (the daily route sheet, which reads in manual sequence).
    index('properties_route_order_idx').on(t.isActive, t.deletedAt, t.routeSortOrder),

    // Serves the map/routing viewport fetch: … where latitude is not null and longitude
    // is not null. Partial, because rows without coordinates can never satisfy that query
    // and there is no point storing them in the index.
    index('properties_geo_idx')
      .on(t.latitude, t.longitude)
      .where(sql`${t.latitude} is not null and ${t.longitude} is not null`),

    check('properties_address_not_blank', sql`length(btrim(${t.addressLine1})) > 0`),
    check('properties_latitude_range', sql`${t.latitude} is null or ${t.latitude} between -90 and 90`),
    check(
      'properties_longitude_range',
      sql`${t.longitude} is null or ${t.longitude} between -180 and 180`,
    ),

    // Coordinates and their provenance move as one unit. A lat with no lng, or either with
    // no geocoded_at, means a half-written geocode we would not be able to audit later.
    check(
      'properties_geocode_complete',
      sql`(${t.latitude} is null and ${t.longitude} is null and ${t.geocodedAt} is null and ${t.geocodeSource} is null)
          or (${t.latitude} is not null and ${t.longitude} is not null and ${t.geocodedAt} is not null and ${t.geocodeSource} is not null)`,
    ),

    check(
      'properties_turf_area_positive',
      sql`${t.turfAreaSqft} is null or ${t.turfAreaSqft} > 0`,
    ),
    check(
      'properties_estimated_minutes_positive',
      sql`${t.estimatedServiceMinutes} is null or ${t.estimatedServiceMinutes} > 0`,
    ),

    // An alternative is only meaningful as a NARROWING of a prohibition. A row reading
    // `sand_or_grit_ok` with `is_no_salt = false` describes a restriction while imposing none, and
    // the crew panel would show a permission for a rule that is not in force.
    check(
      'properties_no_salt_alternative_needs_flag',
      sql`${t.noSaltAlternative} = 'none' or ${t.isNoSalt}`,
    ),

    // Blank text would raise the flag with nothing to read. The form normalises blank to null; this
    // makes that the database's rule rather than one caller's habit.
    //
    // A REGEX, NOT `btrim(...) <> ''`. One-argument `btrim` strips SPACES only, so "\n\t" passed
    // it — caught by integration/schema.test.ts on the first run. `[^[:space:]]` asks for one
    // character that is not whitespace of any kind.
    check(
      'properties_snow_pile_restrictions_not_blank',
      sql`${t.snowPileRestrictions} is null or ${t.snowPileRestrictions} ~ '[^[:space:]]'`,
    ),
  ],
)
