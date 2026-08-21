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

    // Salting a property whose owner refused salt is a liability event (pets, plantings),
    // so this is a column the field screen can hard-block on, not a phrase buried in text.
    isNoSalt: boolean('is_no_salt').notNull().default(false),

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
  ],
)
