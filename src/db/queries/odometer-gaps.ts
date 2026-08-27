import 'server-only'

import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { can } from '@/lib/auth'
import { businessLocalDate } from '@/lib/datetime'

import {
  classifyOdometerDay,
  type OdometerGapReport,
  type OdometerGapRow,
} from '@/components/office/odometer-gap-view-model'

import type { Viewer } from './viewer'

// THE ODOMETER GAP REPORT — "which trucks have no reading for this day" (TURF-060).
//
// WHY A REPORT OF WHAT IS *MISSING* RATHER THAN A LIST OF WHAT WAS RECORDED. Mileage is an IRS
// deduction, and the failure mode of a tax record is not a wrong number — it is an ABSENT one that
// nobody noticed until April. A screen listing the readings you have looks complete precisely when
// it is not, because the truck nobody logged simply is not on it. So this lists the machines with NO
// row, which is the only shape that makes an omission visible on the day it happens.
//
// GATED ON `equipment:read:list`, which office holds and crew is forbidden by a module-load
// invariant (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS). That is the right gate here even
// though this query selects no money: the report names every machine in the fleet and which crew had
// it, which is fleet-wide information, and CLAUDE.md is explicit that per-worker figures are
// office-only. The crew-facing read is `getAssignedMachinesForCrew`, scoped to their own machines.
//
// NO MONEY IN ANY SELECT IN THIS FILE. `equipment.purchase_price_micros` is one column away on a
// table this query already joins, so its absence is deliberate: this surface has no use for it, and
// a Server Component that renders a subset still serializes the whole object into the RSC payload
// (docs/security-baseline.md § 1).


/**
 * WHICH ODOMETER-BEARING MACHINES LACK A TRUSTWORTHY READING FOR ONE DAY.
 *
 * DEFAULTS TO YESTERDAY, NOT TODAY, and that is the whole usability point. Today's readings are
 * legitimately incomplete until the crews park — a report defaulting to today would show every truck
 * as missing at 2pm every day, which trains the office to ignore it. Yesterday is the first day about
 * which "no reading" is unambiguously a problem.
 */
export async function getOdometerGapReport(
  viewer: Viewer,
  logDate?: string,
): Promise<OdometerGapReport> {
  const day = logDate ?? previousDay(businessLocalDate())

  if (!can(viewer.role, 'equipment:read:list')) {
    return { logDate: day, rows: [], machineCount: 0 }
  }

  /**
   * ONE STATEMENT, THREE JOINS, rather than a fleet query followed by a lookup per machine. At 16
   * machines the per-row form is invisible; the reason to write it this way is that the
   * `(log_date, equipment_id)` index exists precisely for this access pattern, and a loop would not
   * use it.
   *
   * `leftJoin` on the log is what makes this a report of ABSENCE: the machine appears whether or not
   * a row exists, and `log.id is null` is the missing case. An inner join would silently produce the
   * report's own bug — listing only machines that already have readings.
   */
  const rows = await db
    .select({
      equipmentId: equipment.id,
      label: equipment.name,
      category: equipment.category,
      crewName: crewEquipmentAssignments.crew,
      startMiles: equipmentDailyLogs.odometerStartMiles,
      endMiles: equipmentDailyLogs.odometerEndMiles,
      /**
       * THE PREVIOUS READING, as a correlated subquery rather than a second round trip.
       *
       * `log_date < day`, not `= day - 1`: a crew that did not work Sunday must compare against
       * Saturday, and an equality test would report a false discontinuity every Monday and after
       * every rain day.
       */
      previousEndMiles: sql<number | null>`(
        select prev.odometer_end_miles
        from ${equipmentDailyLogs} prev
        where prev.equipment_id = ${equipment.id}
          and prev.log_date < ${day}
          and prev.odometer_end_miles is not null
        order by prev.log_date desc
        limit 1
      )`,
    })
    .from(equipment)
    .leftJoin(
      equipmentDailyLogs,
      and(eq(equipmentDailyLogs.equipmentId, equipment.id), eq(equipmentDailyLogs.logDate, day)),
    )
    /**
     * THE DERIVED CREW, and the date range is the substance of it.
     *
     * A `leftJoin` because a machine with no assignment must still appear — Truck 2 in the seed is
     * exactly that case, and an inner join would silently drop the backup truck from a report whose
     * entire purpose is to name what is missing. That would be the worst possible bug here: a report
     * of omissions that itself omits.
     *
     * `assigned_on <= day and (released_on is null or released_on >= day)` — both ends INCLUSIVE,
     * matching the schema's own comment: "a machine handed over on the 14th worked the 14th for the
     * new crew". Using the OPEN row instead (`released_on is null`) would be wrong for any historical
     * date, attributing March's miles to whoever holds the truck today.
     */
    .leftJoin(
      crewEquipmentAssignments,
      and(
        eq(crewEquipmentAssignments.equipmentId, equipment.id),
        sql`${crewEquipmentAssignments.assignedOn} <= ${day}`,
        or(
          isNull(crewEquipmentAssignments.releasedOn),
          sql`${crewEquipmentAssignments.releasedOn} >= ${day}`,
        ),
      ),
    )
    .where(
      and(
        isNull(equipment.deletedAt),
        // ONLY MACHINES WITH ODOMETERS — the same categories `equipment_daily_logs_category_has_odometer`
        // permits. A mower on this report would be an item the office can never clear.
        sql`${equipment.category} in ('truck', 'skid_steer')`,
        /**
         * SOLD AND RETIRED MACHINES ARE EXCLUDED, and this is the difference between a report that
         * gets used and one that does not. Their history must survive (the log FK is `restrict`) and
         * they remain joinable forever, but nobody drove the truck that was sold in March — listing
         * it as "no reading yesterday" would be an item that can never be cleared, and one
         * permanently-unclearable row is enough to teach the office that this screen is noise.
         */
        or(eq(equipment.status, 'active'), eq(equipment.status, 'in_repair')),
      ),
    )
    .orderBy(asc(equipment.name))

  const gaps: OdometerGapRow[] = []

  for (const row of rows) {
    // Narrowed rather than asserted: the SQL filter already restricts the categories, but an `as`
    // cast would make a future widening of that filter a silent type lie (docs/standards.md).
    const category =
      row.category === 'truck' || row.category === 'skid_steer' ? row.category : null
    if (category === null) continue

    const startMiles = row.startMiles === null ? null : Number(row.startMiles)
    const endMiles = row.endMiles === null ? null : Number(row.endMiles)
    const previousEndMiles = row.previousEndMiles === null ? null : Number(row.previousEndMiles)

    // THE RULE LIVES IN `classifyOdometerDay`, not here. This loop only maps rows; a machine with
    // nothing wrong produces no entry.
    const kind = classifyOdometerDay({ startMiles, endMiles, previousEndMiles })
    if (kind === null) continue

    gaps.push({
      equipmentId: row.equipmentId,
      label: row.label,
      category,
      crewName: row.crewName,
      // Reported as stored. For `missing` both are null by definition; for `discontinuity` the office
      // needs to see the wrong number, not a blank.
      startMiles,
      endMiles,
      kind,
      previousEndMiles,
    })
  }

  return { logDate: day, rows: gaps, machineCount: rows.length }
}

/**
 * The calendar day before `date`, as 'YYYY-MM-DD'.
 *
 * Done in UTC on purpose, and it is safe BECAUSE the input is already a business-local calendar date
 * rather than an instant: `businessLocalDate()` resolved the timezone question, so this is pure
 * date arithmetic with no zone left in it. Using local-time `Date` methods here would reintroduce the
 * offset this project spends `src/lib/datetime.ts` avoiding.
 */
function previousDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  parsed.setUTCDate(parsed.getUTCDate() - 1)
  return parsed.toISOString().slice(0, 10)
}
