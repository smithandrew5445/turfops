import 'server-only'

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { divisions } from '@/db/schema/divisions'
import { crewPersonAssignments } from '@/db/schema/crew-people'
import { crews } from '@/db/schema/crews'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'

import type { Viewer } from './viewer'

// The property record page (TURF-006): the property, its crew notes, and its visit activity
// thread with photo thumbnails, newest first.
//
// Called by a Server Component, which authorizes first (ADR-0002) and passes its role in.
// This module does not read a session — a query that fetched its own session would make the
// caller's guard optional, and an optional guard is a missing guard.
//
// EXPLICIT FIELD SELECTION THROUGHOUT. Never `select()` with no argument: the visits row alone
// carries revenue_micros, labor_cost_micros and materials_billed_micros, and a Server
// Component that renders only a subset still SERIALIZES the whole object into the RSC payload
// — so an unselected money column is a money column shipped to a crew tablet.

/** How many visits the activity thread shows before "load more". A property with four years of
 *  weekly mowing has ~200 visits; rendering all of them is a slow page and a large payload for
 *  rows nobody scrolls to.
 *
 *  EXPORTED because the mapper decides "is there earlier activity?" by comparing the row count
 *  against this limit. That comparison used a hardcoded 25 in the other file, so changing the
 *  limit here would have silently broken the "Load earlier activity" button — either hiding it
 *  when there was more, or offering it when there was not. */
export const ACTIVITY_THREAD_LIMIT = 25

export type PropertyActivityPhoto = {
  id: string
  storageKey: string
  contentType: string
  caption: string | null
  takenAt: Date | null
  uploadedAt: Date
  source: 'crew' | 'customer'
}

/**
 * Another crew that helped on this visit (TURF-045).
 *
 * `crewId` is carried alongside the name because the remove control needs it — the unique key on
 * `visit_crew_assists` is (visit_id, crew_id), and nothing in this codebase addresses a crew by its
 * label (TURF-031).
 */
export type PropertyActivityAssist = {
  crewId: string
  crewName: string
  /** numeric(6,2) as a string, same reasoning as `laborHours`: the displayed value is exactly what
   *  was stored, never a float round-trip. */
  laborHours: string | null
  /** Null is legitimate partial knowledge — the office may know a crew helped and for how long
   *  without knowing how many came. `visit_crew_assists_size_needs_hours` allows precisely this
   *  direction and refuses the other. */
  assistingCrewSize: number | null
}

export type PropertyActivityVisit = {
  id: string
  scheduledDate: string
  status: 'scheduled' | 'in_progress' | 'complete' | 'skipped' | 'canceled'
  serviceType: 'mowing' | 'cleanup_spring' | 'cleanup_fall' | 'snow' | 'landscape' | 'treatment'
  divisionName: string
  assignedCrew: string | null
  arrivalAt: Date | null
  departureAt: Date | null
  /** numeric(6,2) — the driver hands back a decimal string, and it stays a string so the
   *  displayed value is exactly what was stored. */
  laborHours: string | null
  equipmentUsed: string | null
  crewNote: string | null
  whoWasHere: string | null
  completedAt: Date | null
  skipReason: string | null
  skipNote: string | null
  isBillable: boolean | null
  cancelReason: string | null
  cancelNote: string | null
  rescheduledToVisitId: string | null
  /** Snow only. numeric(4,1) as a string, same reasoning as laborHours. */
  accumulationInches: string | null
  materialsUsed: string | null
  photos: readonly PropertyActivityPhoto[]
  /** Crews that helped, beyond the one booked on the visit (TURF-045). */
  assists: readonly PropertyActivityAssist[]
  /**
   * Office-only money, in microdollars (src/lib/money.ts). ABSENT, not null, for a crew
   * caller: the key is never added to the object, so it cannot reach the RSC payload.
   */
  revenueMicros?: bigint | null
  materialsBilledMicros?: bigint | null
  /** The headcount recorded at the stop, and how many people the roster had on that crew that day
   *  (TURF-069). Both ABSENT for a role that may not see the roster. */
  crewSize?: number | null
  rosterSize?: number
}

export type PropertyActivityThread = {
  property: {
    id: string
    label: string | null
    addressLine1: string
    addressLine2: string | null
    city: string
    state: string
    postalCode: string
    latitude: string | null
    longitude: string | null
    type: 'residential' | 'commercial' | 'industrial' | 'municipal'
    turfAreaSqft: number | null
    estimatedServiceMinutes: number | null
    /** TURF-002. The laminated card in the truck: gate code, dog, slope, where to park. */
    crewNotes: string | null
    gateDetails: string | null
    obstacles: string | null
    slopeNotes: string | null
    parkingNotes: string | null
    requiresAccessCode: boolean
    hasAnimalWarning: boolean
    isNoSalt: boolean
    /** What the crew MAY use instead, when `isNoSalt` is set (TURF-028 (a)). */
    noSaltAlternative: 'none' | 'sand_or_grit_ok' | 'pet_safe_deicer_ok' | 'customer_supplies_own'
    /** Where snow may not be piled (TURF-037); null when unrestricted. */
    snowPileRestrictions: string | null
    routeSortOrder: number
    isActive: boolean
    customerId: string
    customerName: string
    customerStatus: 'active' | 'suspended' | 'inactive'
    /** Contact details for the record's phone/email panel. Not restricted fields; see the select. */
    customerPhone: string | null
    customerEmail: string | null
    /** A calendar date (`date` column), not an instant. */
    customerSince: string | null
  }
  visits: readonly PropertyActivityVisit[]
  /**
   * The row limit this query actually applied.
   *
   * Returned rather than re-derived by the caller: `getPropertyRecord` decides whether to offer
   * "Load earlier activity" by checking whether the thread came back full, and a caller that
   * passed its own `limit` would make a comparison against the module default wrong.
   */
  limit: number
}

// The columns every caller gets. Money is deliberately not in here.
const VISIT_THREAD_COLUMNS = {
  id: visits.id,
  scheduledDate: visits.scheduledDate,
  status: visits.status,
  serviceType: visits.serviceType,
  divisionName: divisions.name,
  assignedCrew: visits.assignedCrew,
  arrivalAt: visits.arrivalAt,
  departureAt: visits.departureAt,
  laborHours: visits.laborHours,
  equipmentUsed: visits.equipmentUsed,
  crewNote: visits.crewNote,
  whoWasHere: visits.whoWasHere,
  completedAt: visits.completedAt,
  skipReason: visits.skipReason,
  skipNote: visits.skipNote,
  isBillable: visits.isBillable,
  cancelReason: visits.cancelReason,
  cancelNote: visits.cancelNote,
  rescheduledToVisitId: visits.rescheduledToVisitId,
  accumulationInches: visits.accumulationInches,
  materialsUsed: visits.materialsUsed,
} as const

// Added only for a caller holding `financials:read`. labor_cost_micros is absent even for the
// office here: per-worker cost belongs on the job-costing report, not the property page
// (CLAUDE.md — office-only, and this page is screen-shared with customers).
const VISIT_MONEY_COLUMNS = {
  revenueMicros: visits.revenueMicros,
  materialsBilledMicros: visits.materialsBilledMicros,
} as const

// Added only for a caller holding `roster:manage`. The day is the scheduled date, as in the /crews day
// lookup, and both ends of an assignment count.
const VISIT_ROSTER_COLUMNS = {
  crewSize: visits.crewSize,
  rosterSize: sql<number>`(
    select count(*)::int from ${crewPersonAssignments}
    where ${crewPersonAssignments.crewId} = ${visits.crewId}
      and ${crewPersonAssignments.assignedOn} <= ${visits.scheduledDate}
      and (${crewPersonAssignments.releasedOn} is null
        or ${crewPersonAssignments.releasedOn} >= ${visits.scheduledDate})
  )`,
} as const

/**
 * Load a property and its visit activity thread, newest visit first.
 *
 * Returns null when the property does not exist or is soft-deleted, so the caller renders a
 * 404 rather than an empty page that reads as "a property with no history".
 */
export async function getPropertyActivityThread(
  propertyId: string,
  viewer: Viewer,
  options: { limit?: number } = {},
): Promise<PropertyActivityThread | null> {
  const canReadMoney = can(viewer.role, 'financials:read')
  const limit = options.limit ?? ACTIVITY_THREAD_LIMIT

  // The customer join supplies the account name and its suspended flag — non-payment must be
  // visible on the property page without a second round trip. Deliberately NOT selecting
  // terms, tax_exempt_certificate, or invoice_delivery_method: none are rendered here, and all
  // three are restricted fields (src/lib/auth/roles.ts).
  const propertyRows = await db
    .select({
      id: properties.id,
      label: properties.label,
      addressLine1: properties.addressLine1,
      addressLine2: properties.addressLine2,
      city: properties.city,
      state: properties.state,
      postalCode: properties.postalCode,
      latitude: properties.latitude,
      longitude: properties.longitude,
      type: properties.type,
      turfAreaSqft: properties.turfAreaSqft,
      estimatedServiceMinutes: properties.estimatedServiceMinutes,
      crewNotes: properties.crewNotes,
      gateDetails: properties.gateDetails,
      obstacles: properties.obstacles,
      slopeNotes: properties.slopeNotes,
      parkingNotes: properties.parkingNotes,
      requiresAccessCode: properties.requiresAccessCode,
      hasAnimalWarning: properties.hasAnimalWarning,
      isNoSalt: properties.isNoSalt,
      noSaltAlternative: properties.noSaltAlternative,
      snowPileRestrictions: properties.snowPileRestrictions,
      routeSortOrder: properties.routeSortOrder,
      isActive: properties.isActive,
      customerId: properties.customerId,
      customerName: customers.name,
      customerStatus: customers.status,
      // CONTACT DETAILS AND NOTHING MORE. The office standing at a property record needs to phone the
      // customer without navigating away — that is the panel's whole job, and until now it rendered
      // empty because these four were never selected.
      //
      // Deliberately NOT widened to terms, the tax-exempt certificate or the invoice-delivery method:
      // those are restricted financial fields (src/lib/auth/roles.ts) and nothing on this screen renders
      // them, so selecting them would put money in a payload for no reader. `customer_since` is neither
      // restricted nor money — it is the "customer since 2019" line that tells an operator whether they
      // are talking to a new account or a fifteen-year one.
      customerPhone: customers.billingPhone,
      customerEmail: customers.billingEmail,
      customerSince: customers.customerSince,
    })
    .from(properties)
    .innerJoin(customers, eq(properties.customerId, customers.id))
    .where(and(eq(properties.id, propertyId), isNull(properties.deletedAt)))
    .limit(1)

  const property = propertyRows[0]
  if (property === undefined) return null

  // Hits visits_property_date_idx (property_id, deleted_at, scheduled_date desc) — the index
  // bedrock added for exactly this query. created_at breaks the tie so two visits on one date
  // (a doubled-up mow, a duplicate) have a stable order rather than a shuffling one.
  const columns = {
    ...VISIT_THREAD_COLUMNS,
    ...(canReadMoney ? VISIT_MONEY_COLUMNS : {}),
    ...(can(viewer.role, 'roster:manage') ? VISIT_ROSTER_COLUMNS : {}),
  }

  const visitRows = await db
    .select(columns)
    .from(visits)
    .innerJoin(divisions, eq(visits.divisionId, divisions.id))
    .where(and(eq(visits.propertyId, propertyId), isNull(visits.deletedAt)))
    .orderBy(desc(visits.scheduledDate), desc(visits.createdAt))
    .limit(limit)

  // Both fan-outs in parallel: neither depends on the other, and serialising them would add a round
  // trip to a screen the office opens all day.
  const visitIds = visitRows.map((visit) => visit.id)
  const [photosByVisit, assistsByVisit] = await Promise.all([
    getPhotosForVisits(visitIds),
    getAssistsForVisits(visitIds),
  ])

  return {
    property,
    visits: visitRows.map((visit) => ({
      ...visit,
      photos: photosByVisit.get(visit.id) ?? [],
      assists: assistsByVisit.get(visit.id) ?? [],
    })),
    limit,
  }
}

/**
 * Assisting crews for a set of visits, grouped by visit id (TURF-045).
 *
 * A separate grouped query for the same reason as the photos above: joining would multiply every
 * visit row by its assist count and re-transfer the visit's columns once per assist.
 *
 * NOT GATED ON `financials:read`. An assist is a headcount and a duration, not money — the same
 * argument `visits.crew_size` makes. What IS office-only is the WRITE (`visit:write:job_costing`) and
 * the per-crew hours roll-up it feeds; the fact that another crew helped at an address is
 * operational, and this query is only ever called from the office property record anyway.
 */
export async function getAssistsForVisits(
  visitIds: readonly string[],
): Promise<Map<string, PropertyActivityAssist[]>> {
  const grouped = new Map<string, PropertyActivityAssist[]>()
  // `inArray` with an empty list generates `in ()`, a Postgres syntax error.
  if (visitIds.length === 0) return grouped

  const rows = await db
    .select({
      visitId: visitCrewAssists.visitId,
      crewId: visitCrewAssists.crewId,
      // THE NAME OFF THE JOINED `crews` ROW, not the denormalised `assisting_crew` column. The two
      // are pinned together by `visit_crew_assists_crew_fk` so they cannot differ, and reading the
      // canonical one means a crew is spelled identically everywhere it appears (TURF-031).
      crewName: crews.name,
      laborHours: visitCrewAssists.laborHours,
      assistingCrewSize: visitCrewAssists.assistingCrewSize,
    })
    .from(visitCrewAssists)
    .innerJoin(crews, eq(visitCrewAssists.crewId, crews.id))
    .where(inArray(visitCrewAssists.visitId, [...visitIds]))
    .orderBy(asc(crews.sortOrder), asc(crews.name))

  for (const row of rows) {
    const { visitId, ...assist } = row
    const bucket = grouped.get(visitId)
    if (bucket === undefined) grouped.set(visitId, [assist])
    else bucket.push(assist)
  }

  return grouped
}

/**
 * Photos for a set of visits, grouped by visit id.
 *
 * A separate query rather than a third join: joining photos would multiply every visit row by
 * its photo count and re-transfer the visit's columns once per photo. Two round trips move less
 * data than one fan-out join, and the grouping is trivial.
 */
export async function getPhotosForVisits(
  visitIds: readonly string[],
): Promise<Map<string, PropertyActivityPhoto[]>> {
  const grouped = new Map<string, PropertyActivityPhoto[]>()
  // `inArray` with an empty list generates `in ()`, which is a syntax error in Postgres.
  if (visitIds.length === 0) return grouped

  const rows = await db
    .select({
      id: photos.id,
      visitId: photos.visitId,
      storageKey: photos.storageKey,
      contentType: photos.contentType,
      caption: photos.caption,
      takenAt: photos.takenAt,
      uploadedAt: photos.uploadedAt,
      source: photos.source,
    })
    .from(photos)
    .where(
      and(
        inArray(photos.visitId, [...visitIds]),
        isNull(photos.deletedAt),
        // A pending or rejected customer upload is a moderation-queue item, not a service
        // record, and must not appear in the property's evidence thread.
        eq(photos.moderationStatus, 'approved'),
      ),
    )
    .orderBy(photos.uploadedAt)

  for (const row of rows) {
    const { visitId, ...photo } = row
    const bucket = grouped.get(visitId)
    if (bucket === undefined) grouped.set(visitId, [photo])
    else bucket.push(photo)
  }

  return grouped
}
