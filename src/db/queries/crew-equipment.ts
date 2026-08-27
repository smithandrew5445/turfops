import 'server-only'

import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { assertNoRestrictedFields, can } from '@/lib/auth'

import type { ScopedViewer } from './viewer'

// THE CREW-SCOPED EQUIPMENT READ (TURF-060).
//
// A SEPARATE FILE FROM `crew-assignments.ts`, deliberately. That file is gated on
// `equipment:read:list` — a permission crew is forbidden by a module-load invariant
// (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS) — and it should STAY that way. Adding a crew
// branch to an office query is how the office column list ends up on a tablet: one conditional
// spread away from serializing `purchase_price_micros` into an RSC payload.
//
// So this is the shape `roles.ts:68-74` predicted before either existed: "it needs its own query
// with the price column absent from the select rather than a redaction pass over the office one."
//
// NO MONEY IN ANY SELECT IN THIS FILE, AND THERE IS NO CONDITIONAL THAT COULD ADD ONE.
// `equipment.purchase_price_micros` is on a table this file joins, so its absence is the control.
// A Server Component that renders a subset still serializes the whole object into the RSC payload
// (docs/security-baseline.md § 1), which is why "select it and don't render it" is not an option.
// `assertNoRestrictedFields` is wired below as the tripwire, because the invariant test in roles.ts
// canNOT catch a price column arriving through this path — it only checks which permissions crew
// holds, not what a query selects.

/**
 * A machine the crew currently holds, reduced to what an odometer form needs.
 *
 * `label` is what the crew reads on the banner. Without it a reading is a number in a box, and a
 * six-digit figure entered against the wrong truck is worse than no figure at all — it is a wrong
 * tax record that looks right.
 */
export type AssignedMachine = {
  equipmentId: string
  /** `equipment.name` — "Truck 1". The crew's own word for it. */
  label: string
  /** Needed because the composite FK demands the category be written alongside the id, and the
   *  CHECK only permits odometer-bearing categories. Never inferred client-side. */
  category: 'truck' | 'skid_steer'
  /** Make/model/year, for disambiguation when two trucks are both "the F-250". Nullable columns,
   *  so this is a display string assembled here rather than three fields on the wire. */
  description: string | null
  /** Today's reading, if one has already been entered — so the banner shows a filled state rather
   *  than inviting a second entry that would silently UPDATE the first. */
  today: { startMiles: number | null; endMiles: number | null } | null
  /**
   * THE PREFILL. The most recent reading STRICTLY BEFORE today for this machine, so start-of-day
   * defaults to yesterday's end and the foreman edits a digit instead of typing six.
   *
   * `null` on day one for every truck, which is correct and not an error state: the table starts
   * empty by design (the ticket refuses a fabricated backfill, because the gap report must be
   * honest on day 2). The form accepts a blank start.
   */
  previous: { logDate: string; endMiles: number | null } | null
}

/**
 * WHICH MACHINES THIS CREW HAS TODAY, with the readings the odometer banner needs.
 *
 * ODOMETER-BEARING CATEGORIES ONLY. The CHECK constraint
 * `equipment_daily_logs_category_has_odometer` permits `truck` and `skid_steer`, so returning a
 * mower here would offer the crew a form whose submission the database refuses — a control that
 * exists only to fail. Filtered in SQL rather than in the caller so there is one definition.
 *
 * SCOPED BY THE OPEN ASSIGNMENT, NOT BY A CREW COLUMN ON THE LOG. This is the same derivation the
 * office gap report uses and the reason `equipment_daily_logs` has no `crew_id` (ADR-0014): the
 * truck row knows which crew held it that day, so the cross-crew case attributes correctly by
 * construction.
 *
 * Returns [] for `kind: 'none'` and for a role without the permission — never "all machines". The
 * failure direction is a crew that cannot log rather than a crew handed the fleet.
 */
export async function getAssignedMachinesForCrew(
  viewer: ScopedViewer,
): Promise<readonly AssignedMachine[]> {
  if (!can(viewer.role, 'equipment:read:assigned')) return []

  // An office viewer legitimately holds the permission but has no single crew to scope by, and
  // `kind: 'all'` here would mean "every truck", which is the office gap report's job rather than
  // this one. `kind: 'none'` is an unresolved crew identity — empty, never everything.
  const { scope } = viewer
  if (scope.kind !== 'assigned_today') return []

  // THE SCOPE'S DATE, AND THERE IS NO DATE PARAMETER TO OVERRIDE IT. viewer.ts states the rule:
  // honouring a caller-supplied date for a crew reopens exactly the hole `visitScopeFor` closes — a
  // tablet asking for another day. `scope.localDate` is resolved server-side from the session, so
  // this function has no way to be pointed at a different day.
  const logDate = scope.localDate

  const rows = await db
    .select({
      equipmentId: equipment.id,
      label: equipment.name,
      category: equipment.category,
      make: equipment.make,
      model: equipment.model,
      year: equipment.year,
    })
    .from(crewEquipmentAssignments)
    .innerJoin(equipment, eq(equipment.id, crewEquipmentAssignments.equipmentId))
    .where(
      and(
        // `released_on is null` is the exact predicate of the partial unique index
        // `crew_equipment_assignments_one_open_per_equipment`, so at most one crew holds a machine.
        isNull(crewEquipmentAssignments.releasedOn),
        eq(crewEquipmentAssignments.crew, scope.assignedCrew),
        // A machine assigned starting TOMORROW is not this crew's today. Without this an
        // assignment created in advance would appear on the banner a day early.
        lte(crewEquipmentAssignments.assignedOn, logDate),
        isNull(equipment.deletedAt),
        // Sold and retired machines keep their history (the log FK is `restrict`) but take no new
        // readings — nobody drove the truck that was sold in March.
        or(eq(equipment.status, 'active'), eq(equipment.status, 'in_repair')),
        sql`${equipment.category} in ('truck', 'skid_steer')`,
      ),
    )
    .orderBy(asc(equipment.name))

  const machines = await Promise.all(
    rows.map(async (row) => {
      // Narrowed rather than asserted: the SQL filter above already restricts the categories, but
      // an `as` cast here would make a future widening of that filter a silent type lie
      // (docs/standards.md — no assertions to silence the compiler).
      const category = row.category === 'truck' || row.category === 'skid_steer' ? row.category : null
      if (category === null) return null

      const [todaysReading, previous] = await Promise.all([
        readingOn(row.equipmentId, logDate),
        previousReading(row.equipmentId, logDate),
      ])

      return {
        equipmentId: row.equipmentId,
        label: row.label,
        category,
        description: describeMachine(row.make, row.model, row.year),
        today: todaysReading,
        previous,
      }
    }),
  )

  const result = machines.filter((machine): machine is AssignedMachine => machine !== null)

  // THE TRIPWIRE, not a filter. Money in this payload is a programming bug in a file whose whole
  // purpose is that money never enters it, so it throws and reaches an error boundary rather than
  // being quietly stripped (ADR-0003 § 2).
  assertNoRestrictedFields(viewer.role, result)

  return result
}

/** Today's row for one machine, or null if nothing has been entered yet. */
async function readingOn(
  equipmentId: string,
  logDate: string,
): Promise<{ startMiles: number | null; endMiles: number | null } | null> {
  const rows = await db
    .select({
      startMiles: equipmentDailyLogs.odometerStartMiles,
      endMiles: equipmentDailyLogs.odometerEndMiles,
    })
    .from(equipmentDailyLogs)
    .where(
      and(eq(equipmentDailyLogs.equipmentId, equipmentId), eq(equipmentDailyLogs.logDate, logDate)),
    )
    .limit(1)

  return rows[0] ?? null
}

/**
 * The latest reading STRICTLY BEFORE `logDate` — the prefill source.
 *
 * `< logDate`, not `= yesterday`. A crew that did not work Sunday must prefill from Saturday, and
 * an equality test would offer a blank box every Monday and after every rain day. The
 * `(log_date, equipment_id)` index serves this ordering.
 *
 * `end_miles` is what prefills the next day's START, because that is the same physical number: the
 * dash reading when the truck was parked is the reading when it is started again.
 */
async function previousReading(
  equipmentId: string,
  logDate: string,
): Promise<{ logDate: string; endMiles: number | null } | null> {
  const rows = await db
    .select({
      logDate: equipmentDailyLogs.logDate,
      endMiles: equipmentDailyLogs.odometerEndMiles,
    })
    .from(equipmentDailyLogs)
    .where(
      and(
        eq(equipmentDailyLogs.equipmentId, equipmentId),
        sql`${equipmentDailyLogs.logDate} < ${logDate}`,
      ),
    )
    .orderBy(sql`${equipmentDailyLogs.logDate} desc`)
    .limit(1)

  return rows[0] ?? null
}

/** "F-250 (2019)" — assembled from three nullable columns, empty string never returned. */
function describeMachine(
  make: string | null,
  model: string | null,
  year: number | null,
): string | null {
  const name = [make, model].filter((part) => part !== null && part !== '').join(' ')
  if (name === '' && year === null) return null
  if (name === '') return `${year}`
  return year === null ? name : `${name} (${year})`
}
