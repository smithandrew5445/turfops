import 'server-only'

import { and, eq, isNotNull, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'
import {
  rateOrSuppressed,
  type CrewRate,
  type JobCostingReport,
  type MachineRate,
} from '@/components/office/job-costing-view-model'

import type { Viewer } from './viewer'

// THE JOB-COSTING READ (Slice 6, increment 1) — the payoff for four slices of capture.
//
// CLAUDE.md § Job costing is the spine: equipment right-sizing, revenue per worker-hour and five other
// features "are all the same feature: one record of who did what job, on what equipment, from when to
// when, for how much revenue". This module is the first thing to read that record back.
//
// GATED ON `financials:read`, which is on `CREW_FORBIDDEN_PERMISSIONS` by a module-load invariant
// (src/lib/auth/roles.ts). Not a UI preference: CLAUDE.md and roadmap.md § "Two cautions" both state
// that per-worker profitability is office-only, and the reason is that the crew figure measures job mix
// as much as pace, so showing it to crews is corrosive rather than motivating.
//
// NO COST PER MACHINE-HOUR IS COMPUTED ANYWHERE IN THIS FILE. ADR-0014 dropped
// `hourly_ownership_cost_micros` before migration 0002 was applied, because hours are never measured in
// this operation and a figure built from guessed inputs, stored as an exact integer, launders a guess
// into an authority. The right-sizing comparison ships on the SPEED number alone.

/**
 * WHICH VISITS COUNT: completed, with revenue AND labor hours.
 *
 * The same predicate for both halves of the report, expressed once. `status = 'complete'` alone is not
 * enough — 2 of the 53 completed visits carry revenue with no hours, and dividing by a null denominator
 * is how a report grows an `Infinity` row that sorts to the top.
 */
const COSTABLE = and(
  eq(visits.status, 'complete'),
  isNotNull(visits.revenueMicros),
  isNotNull(visits.laborHours),
)

export async function getJobCostingReport(viewer: Viewer): Promise<JobCostingReport> {
  if (!can(viewer.role, 'financials:read')) {
    return { machines: [], crews: [], costableVisits: 0, incompleteVisits: 0 }
  }

  const [machines, crews, population] = await Promise.all([
    machineRates(),
    crewRates(),
    visitPopulation(),
  ])

  return { machines, crews, ...population }
}

/**
 * EQUIPMENT RIGHT-SIZING: hours per 1,000 sq ft, per machine, per crew.
 *
 * THE DATE-RANGE JOIN IS THE WHOLE QUERY. A visit is attributed to the machine the crew HELD ON THAT
 * DAY, resolved through `crew_equipment_assignments` — which is why that table has time ranges at all,
 * and why closing a row when a machine moves is load-bearing rather than bookkeeping. Both ends
 * inclusive, matching the schema's own rule: "a machine handed over on the 14th worked the 14th for the
 * new crew."
 *
 * Using the OPEN assignment instead would attribute every historical mow to whatever machine the crew
 * holds today, which would silently destroy the before/after comparison this report exists to make.
 *
 * MOWING ONLY, AND MOWERS ONLY. `hours per 1,000 sq ft` is meaningless for a plow or a trailer, and a
 * crew holds several machines at once — without the category filter every mow would be attributed to
 * the truck and the trailer as well as the mower, inflating the row count and producing three identical
 * rates. The category is cast to text because `equipment_category` is a pgEnum and Postgres has no
 * `LIKE` operator for it.
 */
async function machineRates(): Promise<readonly MachineRate[]> {
  const rows = await db
    .select({
      equipmentId: equipment.id,
      label: equipment.name,
      deckWidthInches: equipment.deckWidthInches,
      crewName: visits.assignedCrew,
      visits: sql<number>`count(*)::int`,
      laborHours: sql<number>`sum(${visits.laborHours})::float8`,
      // Thousands of sq ft, the denominator. Summed rather than averaged: total hours over total area
      // is the rate; the mean of per-visit rates would weight a small property equally with a large one.
      thousandSqFt: sql<number>`(sum(${properties.turfAreaSqft}) / 1000.0)::float8`,
    })
    .from(visits)
    .innerJoin(properties, eq(properties.id, visits.propertyId))
    .innerJoin(
      crewEquipmentAssignments,
      and(
        eq(crewEquipmentAssignments.crew, visits.assignedCrew),
        sql`${visits.scheduledDate} >= ${crewEquipmentAssignments.assignedOn}`,
        sql`(${crewEquipmentAssignments.releasedOn} is null
             or ${visits.scheduledDate} <= ${crewEquipmentAssignments.releasedOn})`,
      ),
    )
    .innerJoin(equipment, eq(equipment.id, crewEquipmentAssignments.equipmentId))
    .where(
      and(
        COSTABLE,
        eq(visits.serviceType, 'mowing'),
        isNotNull(properties.turfAreaSqft),
        sql`${equipment.category}::text like 'mower%'`,
      ),
    )
    .groupBy(equipment.id, equipment.name, equipment.deckWidthInches, visits.assignedCrew)
    .orderBy(visits.assignedCrew, equipment.name)

  return rows.map((row) => ({
    equipmentId: row.equipmentId,
    label: row.label,
    deckWidthInches: row.deckWidthInches,
    crewName: row.crewName ?? 'Unassigned',
    visits: Number(row.visits),
    laborHours: Number(row.laborHours),
    thousandSqFt: Number(row.thousandSqFt),
    // The threshold lives in the view model so this query and any future report cannot disagree about
    // what counts as enough data.
    hoursPer1000SqFt: rateOrSuppressed(
      Number(row.laborHours),
      Number(row.thousandSqFt),
      Number(row.visits),
    ),
  }))
}

/**
 * REVENUE PER WORKER-HOUR, per crew, with assist hours attributed correctly.
 *
 * THREE SEPARATE AGGREGATES, not one join, and the reason is arithmetic rather than style: joining
 * `visit_crew_assists` to `visits` before grouping multiplies the visit rows, so `sum(labor_hours)`
 * would count an assisted visit's hours once per assist. Aggregating each side independently and
 * combining in TypeScript is the formulation that cannot double-count.
 *
 * WHAT GOES IN THE DENOMINATOR, verified against the live rows rather than assumed:
 *
 *   `visits.labor_hours` is pinned by `visits_labor_hours_reconcile` to `elapsed × crew_size`, and for
 *   all three assisted visits in the demo it is EXACTLY that product. So it covers the DISPATCHED crew
 *   only, and an assisting crew's hours were never included in it.
 *
 * Therefore: hours GIVEN to another crew's visit are ADDED to the giver's denominator, and hours
 * RECEIVED are NOT subtracted from the receiver's — there is nothing to take out. Subtracting them
 * would credit the receiving crew with revenue earned over fewer hours than its own people worked.
 *
 * This is the error a review caught before it shipped: an earlier by-hand query ignored assists and
 * reported Crew A at $56.48/hr. The correct figure is $53.68 — Crew A worked 4.75 hours on Crew B's
 * visits that were credited to nobody, so the gap between the crews is WIDER than first reported.
 */
async function crewRates(): Promise<readonly CrewRate[]> {
  const [own, given, received] = await Promise.all([
    db
      .select({
        crewName: visits.assignedCrew,
        visits: sql<number>`count(*)::int`,
        hours: sql<number>`sum(${visits.laborHours})::float8`,
        // Microdollars to dollars at the boundary. `bigint` in, float out — the division is for display
        // and never re-stored, so no precision is being laundered back into the database.
        revenue: sql<number>`(sum(${visits.revenueMicros}) / 1000000.0)::float8`,
      })
      .from(visits)
      .where(COSTABLE)
      .groupBy(visits.assignedCrew),

    db
      .select({
        crewName: visitCrewAssists.assistingCrew,
        hours: sql<number>`coalesce(sum(${visitCrewAssists.laborHours}), 0)::float8`,
        // Assists recorded with NO hours. The column is nullable on purpose — the office sometimes knows
        // a crew helped without knowing for how long — so the denominator is a LOWER bound on hours
        // worked, which makes the rate an UPPER bound. Counted so the UI can say so.
        unquantified: sql<number>`count(*) filter (where ${visitCrewAssists.laborHours} is null)::int`,
      })
      .from(visitCrewAssists)
      .groupBy(visitCrewAssists.assistingCrew),

    db
      .select({
        crewName: visits.assignedCrew,
        hours: sql<number>`coalesce(sum(${visitCrewAssists.laborHours}), 0)::float8`,
      })
      .from(visitCrewAssists)
      .innerJoin(visits, eq(visits.id, visitCrewAssists.visitId))
      .groupBy(visits.assignedCrew),
  ])

  const givenBy = new Map(given.map((row) => [row.crewName, row]))
  const receivedBy = new Map(received.map((row) => [row.crewName ?? '', Number(row.hours)]))

  return own
    .map((row) => {
      const crewName = row.crewName ?? 'Unassigned'
      const assistGiven = givenBy.get(crewName)
      const assistHoursGiven = Number(assistGiven?.hours ?? 0)
      const ownHours = Number(row.hours)

      return {
        crewName,
        visits: Number(row.visits),
        ownHours,
        assistHoursGiven,
        assistHoursReceived: receivedBy.get(crewName) ?? 0,
        revenue: Number(row.revenue),
        revenuePerHour: rateOrSuppressed(
          Number(row.revenue),
          ownHours + assistHoursGiven,
          Number(row.visits),
        ),
        unquantifiedAssists: Number(assistGiven?.unquantified ?? 0),
      }
    })
    // Highest rate first, with suppressed rows last rather than sorted as zero — a crew with too few
    // visits has no position in a ranking.
    .sort((a, b) => (b.revenuePerHour ?? -1) - (a.revenuePerHour ?? -1))
}

/**
 * How many completed visits are costable, and how many are not.
 *
 * THE DENOMINATOR FOR THE WHOLE REPORT, and it is shown rather than kept internal. A reader who knows
 * the figures rest on 51 of 53 completed visits can judge the report; one who does not has to assume it
 * covers everything, which is the assumption that makes a small-n dashboard misleading.
 */
async function visitPopulation(): Promise<{ costableVisits: number; incompleteVisits: number }> {
  const [row] = await db
    .select({
      costable: sql<number>`count(*) filter (
        where ${visits.revenueMicros} is not null and ${visits.laborHours} is not null
      )::int`,
      incomplete: sql<number>`count(*) filter (
        where ${visits.revenueMicros} is null or ${visits.laborHours} is null
      )::int`,
    })
    .from(visits)
    .where(eq(visits.status, 'complete'))

  return {
    costableVisits: Number(row?.costable ?? 0),
    incompleteVisits: Number(row?.incomplete ?? 0),
  }
}
