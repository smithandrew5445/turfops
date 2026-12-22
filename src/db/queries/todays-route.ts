import 'server-only'

import { and, asc, count, desc, eq, gte, isNull, ne, sql } from 'drizzle-orm'

import { SAME_SHIFT_HOURS } from '@/components/field/who-was-here'
import { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { divisions } from '@/db/schema/divisions'
import { properties } from '@/db/schema/properties'
import { visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'

import type { ScopedViewer } from './viewer'

// The day's work — the single most-run query in the app. Serves both the crew field screen
// (TURF-007) and the office route board, which are the same rows at different fidelities.
//
// ROUTE ORDER IS properties.route_sort_order, a manually maintained integer, NOT the output of
// a routing API (CLAUDE.md § Cost rules: per-request routing APIs are the largest cost risk in
// this domain and buy little at ~150 properties).
//
// SCOPE IS A WHERE CLAUSE, NOT A UI DECISION. The caller passes the `VisitScope` its guard
// returned, and a crew scope is filtered to that crew's own assigned visits on that date. There
// is no unscoped crew read path: a `none` scope returns [] rather than everything, so failing to
// resolve a crew's identity yields an empty route, never the whole route book.

export type RouteStop = {
  visitId: string
  /** 1-based position in the day's sequence, so the field screen can render "Stop 3 of 11"
   *  without the crew doing arithmetic on a sort key. */
  sequence: number
  status: 'scheduled' | 'in_progress' | 'complete' | 'skipped' | 'canceled'
  serviceType: 'mowing' | 'cleanup_spring' | 'cleanup_fall' | 'snow' | 'landscape' | 'treatment'
  scheduledDate: string
  assignedCrew: string | null
  arrivalAt: Date | null
  departureAt: Date | null
  completedAt: Date | null
  equipmentUsed: string | null
  crewNote: string | null
  /**
   * How many people worked this stop (TURF-020). Null on a scheduled stop, and on a historical row
   * completed before the column existed.
   *
   * Read on the CREW path deliberately, unlike every money column: it is a headcount, not a rate, so
   * it carries no financial information and it is the crew's own entry being read back. The field
   * screen needs it to default the stepper to the day's established count — see
   * `resolveInitialCrewSize`, and the argument there for why defaulting to 1 would corrupt the data
   * this ticket exists to make trustworthy.
   */
  crewSize: number | null

  divisionId: string
  divisionName: string

  propertyId: string
  propertyLabel: string | null
  addressLine1: string
  addressLine2: string | null
  city: string
  state: string
  postalCode: string
  /** numeric(9,6) as strings — the map component needs exactly what was stored, and a float
   *  round-trip would drift the pin. */
  latitude: string | null
  longitude: string | null
  estimatedServiceMinutes: number | null
  routeSortOrder: number

  /** The three flags a crew must see BEFORE starting work. Columns, not phrases buried in the
   *  notes text, so the field screen can surface them above the prose.
   *
   *  NONE OF THEM BLOCKS ANYTHING — an earlier comment here said the screen "hard-blocks on
   *  isNoSalt"; that gate was declined (ADR-0016). The no-salt control belongs on the
   *  Complete/materials path where the spreader actually goes on (TURF-028 (d)). */
  requiresAccessCode: boolean
  hasAnimalWarning: boolean
  isNoSalt: boolean
  /** What the crew MAY use instead. A bare prohibition forces a choice between the flag and a
   *  hazard, and that false choice is what ADR-0016 turns on (TURF-028 (a)). */
  noSaltAlternative: 'none' | 'sand_or_grit_ok' | 'pet_safe_deicer_ok' | 'customer_supplies_own'
  /** Where snow may not be piled (TURF-037). Null when there is no restriction — the text's
   *  presence is the flag. Read on the route list, on approach, which is when the pile is decided. */
  snowPileRestrictions: string | null
  /** TURF-002. The laminated card in the truck. */
  crewNotes: string | null
  /**
   * When this property's record last CHANGED — not when it was fetched (TURF-028 (e), § 6.4).
   *
   * The route is volatile and the notes are near-static, so one blended freshness figure makes a
   * gate code that has been correct since March look alarmingly old and trains the crew to ignore
   * the label. `updated_at` answers the question the driver actually has: "is this the code from
   * before or after the change dispatch mentioned?"
   */
  propertyUpdatedAt: Date
  gateDetails: string | null
  parkingNotes: string | null

  customerId: string
  customerName: string
  /** Non-payment must be able to block work in the field (docs/domain-rules.md §5), so the
   *  crew screen needs this even though crew reads no other customer data. */
  customerStatus: 'active' | 'suspended' | 'inactive'

  /** Office-only, microdollars. ABSENT, not null, for a crew caller. */
  revenueMicros?: bigint | null
}

const ROUTE_STOP_COLUMNS = {
  visitId: visits.id,
  status: visits.status,
  serviceType: visits.serviceType,
  scheduledDate: visits.scheduledDate,
  assignedCrew: visits.assignedCrew,
  arrivalAt: visits.arrivalAt,
  departureAt: visits.departureAt,
  completedAt: visits.completedAt,
  equipmentUsed: visits.equipmentUsed,
  crewNote: visits.crewNote,
  crewSize: visits.crewSize,

  divisionId: divisions.id,
  divisionName: divisions.name,

  propertyId: properties.id,
  propertyLabel: properties.label,
  addressLine1: properties.addressLine1,
  addressLine2: properties.addressLine2,
  city: properties.city,
  state: properties.state,
  postalCode: properties.postalCode,
  latitude: properties.latitude,
  longitude: properties.longitude,
  estimatedServiceMinutes: properties.estimatedServiceMinutes,
  routeSortOrder: properties.routeSortOrder,

  requiresAccessCode: properties.requiresAccessCode,
  hasAnimalWarning: properties.hasAnimalWarning,
  isNoSalt: properties.isNoSalt,
  noSaltAlternative: properties.noSaltAlternative,
  snowPileRestrictions: properties.snowPileRestrictions,
  crewNotes: properties.crewNotes,
  propertyUpdatedAt: properties.updatedAt,
  gateDetails: properties.gateDetails,
  parkingNotes: properties.parkingNotes,

  customerId: properties.customerId,
  customerName: customers.name,
  customerStatus: customers.status,
} as const

const ROUTE_MONEY_COLUMNS = { revenueMicros: visits.revenueMicros } as const

export type TodaysRouteOptions = {
  /** Filter to one division ("show me only Snow"). Absent means every division. */
  divisionId?: string
  /**
   * Include canceled visits. Default false: a canceled stop is not work, and showing it on a
   * gloved, sunlit field screen invites a crew to drive to it.
   */
  includeCanceled?: boolean
}

/**
 * The visits scheduled for one date, in route order, with their property and division.
 *
 * `scheduledDate` must be a 'YYYY-MM-DD' string matching the Postgres `date` column. The caller
 * gets it from the guard's resolved business-local date, never from a client parameter — a
 * crew tablet supplying its own date could ask for a different day's route.
 */
export async function getRouteForDate(
  scheduledDate: string,
  viewer: ScopedViewer,
  options: TodaysRouteOptions = {},
): Promise<readonly RouteStop[]> {
  // A crew session with no resolved crew or date arrives here as `none` (visitScopeFor).
  // Returning nothing is the correct direction to fail.
  if (viewer.scope.kind === 'none') return []

  // A crew caller may only ever read its OWN assigned work on its OWN local day. The scope's
  // date wins over the argument: honouring a caller-supplied date here would reopen exactly the
  // hole visitScopeFor closes.
  const effectiveDate =
    viewer.scope.kind === 'assigned_today' ? viewer.scope.localDate : scheduledDate

  const conditions = [
    eq(visits.scheduledDate, effectiveDate),
    isNull(visits.deletedAt),
    isNull(properties.deletedAt),
    isNull(customers.deletedAt),
  ]

  if (viewer.scope.kind === 'assigned_today') {
    // THE CREW SCOPE IS AN ID JOIN, NOT A STRING MATCH (TURF-031). This one line was the ticket's
    // headline failure: it compared `visits.assigned_crew` to the label carried on the session, so
    // renaming a crew in one place and not the other gave a crew login an EMPTY DAY — the worst
    // possible failure on a field screen.
    //
    // The session still carries a LABEL (`sessions.assigned_crew`, denormalised so authorization
    // needs no per-request join — src/lib/auth, not this ticket's file), so the label is what
    // arrives here. It is now resolved through `crews` rather than compared to a second copy of
    // itself: the subquery matches `crews.name` case-insensitively and the row's `crew_id` is what
    // is actually filtered on. Both labels cascade from that one crews row (`visits_crew_fk`,
    // `users_crew_fk`), so they cannot disagree — but going through the id means even a stale
    // session issued before a rename resolves to the right crew instead of to nothing.
    //
    // Leads on `visits_crew_date_idx` (crew_id, scheduled_date, deleted_at).
    conditions.push(
      eq(
        visits.crewId,
        db
          .select({ id: crews.id })
          .from(crews)
          .where(eq(sql`lower(${crews.name})`, viewer.scope.assignedCrew.trim().toLowerCase()))
          .limit(1),
      ),
    )
  }
  if (options.divisionId !== undefined) {
    conditions.push(eq(visits.divisionId, options.divisionId))
  }
  if (options.includeCanceled !== true) {
    conditions.push(ne(visits.status, 'canceled'))
  }

  const columns = can(viewer.role, 'financials:read')
    ? { ...ROUTE_STOP_COLUMNS, ...ROUTE_MONEY_COLUMNS }
    : ROUTE_STOP_COLUMNS

  // Leads on visits_schedule_idx (scheduled_date, status, deleted_at). The sort is on the
  // joined properties table so it is a sort rather than an index scan — acceptable at a day's
  // volume (tens of rows), and the alternative would be denormalising route order onto visits,
  // which would then need updating on every property re-sequencing.
  const rows = await db
    .select(columns)
    .from(visits)
    .innerJoin(properties, eq(visits.propertyId, properties.id))
    .innerJoin(customers, eq(properties.customerId, customers.id))
    .innerJoin(divisions, eq(visits.divisionId, divisions.id))
    .where(and(...conditions))
    .orderBy(
      asc(divisions.sortOrder),
      // TODAY'S DISPATCH DECISION BEATS THE STANDING ROUTE (TURF-068), and it is placed FIRST
      // among the property-level keys rather than last.
      //
      // `nulls last` is load-bearing: Postgres defaults ASC to NULLS LAST, but stating it means a
      // future reader — or a future `desc()` — cannot silently invert it. A null here means "the
      // office has not placed this stop today", so it must fall to the standing order BELOW every
      // stop that was placed. The inverse (nulls first) would let five freshly-created visits push
      // a deliberately-placed stop from position 3 to position 8, which is exactly the shuffle the
      // column exists to prevent.
      sql`${visits.displaySequence} asc nulls last`,
      asc(properties.routeSortOrder),
      // Two properties sharing a sort order (a newly added stop defaults to 0) would otherwise
      // shuffle between page loads, and a crew re-reading a shuffled route loses their place.
      asc(properties.addressLine1),
      asc(visits.id),
    )

  return rows.map((row, index) => ({ ...row, sequence: index + 1 }))
}

/**
 * The divisions that actually have work on a date, for the route board's filter chips.
 *
 * A separate small query rather than deriving from the route rows, because the office board
 * needs the chips before it has chosen a division — deriving them from an already-filtered
 * result set would make the chips disappear as soon as one was clicked.
 */
export async function getDivisionsWithWorkOnDate(
  scheduledDate: string,
): Promise<readonly { id: string; name: string; visitCount: number }[]> {
  const rows = await db
    .select({
      id: divisions.id,
      name: divisions.name,
      // count(*) comes back as a bigint, which the driver hands over as a string. Mapped to a
      // number below: a stop count per division fits in an int many times over.
      visitCount: count(visits.id),
    })
    .from(visits)
    .innerJoin(divisions, eq(visits.divisionId, divisions.id))
    .where(
      and(
        eq(visits.scheduledDate, scheduledDate),
        isNull(visits.deletedAt),
        ne(visits.status, 'canceled'),
      ),
    )
    .groupBy(divisions.id, divisions.name, divisions.sortOrder)
    .orderBy(asc(divisions.sortOrder), asc(divisions.name))

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    visitCount: Number(row.visitCount),
  }))
}

/**
 * What the current stop's crew typed under "Who was here?" at the last stop it finished (TURF-069).
 *
 * Only the LAST stop counts, and only if they left it within `SAME_SHIFT_HOURS` of `reference`: if they
 * cleared the box there, the next stop starts blank too. It may read yesterday's route, because a snow
 * night runs through midnight, but it returns that one crew's own text and nothing else.
 */
export async function getPreviousStopNames(
  viewer: ScopedViewer,
  currentVisitId: string,
  reference: Date,
): Promise<string | null> {
  if (viewer.scope.kind === 'none') return null

  const [previous] = await db
    .select({ names: visits.whoWasHere })
    .from(visits)
    .where(
      and(
        eq(
          visits.crewId,
          db.select({ id: visits.crewId }).from(visits).where(eq(visits.id, currentVisitId)),
        ),
        ne(visits.id, currentVisitId),
        eq(visits.status, 'complete'),
        isNull(visits.deletedAt),
        gte(visits.departureAt, new Date(reference.getTime() - SAME_SHIFT_HOURS * 3_600_000)),
      ),
    )
    .orderBy(desc(visits.departureAt), desc(visits.completedAt))
    .limit(1)

  return previous?.names ?? null
}
