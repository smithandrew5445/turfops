'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull, sql } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { err, ok, type Result } from '@/lib/result'
import { fieldErrorsFrom } from '@/lib/field-errors'
import { recordEquipmentLogSchema } from './equipment-logs.schema'

// THE DAILY ODOMETER / HOUR-METER WRITE (TURF-060).
//
// Same order as every action in src/actions/visits.ts, for the same reasons stated there:
//   1. requirePermission(...) FIRST — a Server Action is a public callable URL (ADR-0002).
//   2. Zod-parse. Nothing unvalidated goes further.
//   3. Authorize the ROW, not just the role.
//   4. Persist.
//   5. Return Result<T> (ADR-0003 §1).

export type EquipmentLogResult = {
  equipmentId: string
  logDate: string
  /**
   * True when the upsert UPDATED an existing row for this (equipment, date) rather than inserting.
   *
   * The UI shows "reading updated" rather than "saved", because a foreman who entered 112,340 this
   * morning and 112,390 tonight needs to know the second one replaced the first — that is the
   * intended behaviour of a one-row-per-day log, and silently reporting "saved" for an overwrite is
   * how someone concludes the first entry was lost.
   */
  wasUpdate: boolean
}

/**
 * A machine's category and its current crew, resolved server-side.
 *
 * WHY THE CATEGORY IS READ AND NEVER ACCEPTED. The composite FK
 * `(equipment_id, equipment_category) → equipment(id, category)` means the pair cannot disagree, so
 * a caller-supplied category is either redundant or a lie — and a lie would be refused by a raw FK
 * violation (an opaque 500) rather than a readable message. Same decision `createVisitSchema` makes
 * about a crew label.
 */
type MachineRow = {
  id: string
  category: string
  status: string
  /** The crew holding it via the OPEN assignment row, or null for a free-standing machine (Truck 2
   *  in the seed is exactly this — a realistic backup truck, not a data error). */
  heldByCrew: string | null
}

async function loadMachine(equipmentId: string, logDate: string): Promise<MachineRow | null> {
  const rows = await db
    .select({
      id: equipment.id,
      category: equipment.category,
      status: equipment.status,
      heldByCrew: crewEquipmentAssignments.crew,
    })
    .from(equipment)
    .leftJoin(
      crewEquipmentAssignments,
      and(
        eq(crewEquipmentAssignments.equipmentId, equipment.id),
        isNull(crewEquipmentAssignments.releasedOn),
        sql`${crewEquipmentAssignments.assignedOn} <= ${logDate}`,
      ),
    )
    .where(and(eq(equipment.id, equipmentId), isNull(equipment.deletedAt)))
    .limit(1)

  return rows[0] ?? null
}

/**
 * Identical whether the machine is absent, soft-deleted, or simply not this crew's — a
 * distinguishable message lets a caller enumerate equipment ids and learn which exist. Same
 * contract as `VISIT_NOT_FOUND`.
 */
const EQUIPMENT_NOT_FOUND = {
  code: 'EQUIPMENT_NOT_FOUND',
  message: 'That equipment could not be found.',
} as const

/**
 * RECORD (OR CORRECT) ONE DAY'S READING FOR ONE MACHINE.
 *
 * IDEMPOTENT BY THE UNIQUE INDEX, NOT BY THE KEY. `unique (equipment_id, log_date)` makes this an
 * upsert, so a double submit at a spinner and an offline replay both land on the same row instead of
 * creating a duplicate. That is what makes the queued action safe to replay (the ticket's § Offline).
 *
 * THIS ACTION NEVER GATES ANYTHING AND IS NEVER REQUIRED. A crew locked out at 6pm over a dash
 * reading works on paper and enters everything badly from memory. It is a recordkeeping aid.
 */
export async function recordEquipmentLog(input: unknown): Promise<Result<EquipmentLogResult>> {
  const auth = await requirePermission('equipment:write:daily_log')
  if (!auth.ok) return auth

  const parsed = recordEquipmentLogSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const { equipmentId, logDate, startMiles, endMiles, note } = parsed.data

  const machine = await loadMachine(equipmentId, logDate)
  if (machine === null) return err(EQUIPMENT_NOT_FOUND)

  /**
   * ROW-LEVEL AUTHORIZATION, not just role-level. Holding `equipment:write:daily_log` is not
   * permission to write a reading for an ARBITRARY machine id: without this, any crew tablet could
   * file mileage against every truck in the fleet, and mileage is a tax record.
   *
   * A crew may write only for a machine it currently HOLDS. Office (`kind: 'all'`) may write for any
   * machine, which is the correction path — the office fixes the transposed digit the next morning.
   */
  const { scope } = auth.data
  if (scope.kind === 'none') return err(EQUIPMENT_NOT_FOUND)
  if (scope.kind === 'assigned_today' && machine.heldByCrew !== scope.assignedCrew) {
    return err(EQUIPMENT_NOT_FOUND)
  }

  /**
   * ONLY MACHINES WITH ODOMETERS — mirrors `equipment_daily_logs_category_has_odometer`. Checked
   * here so a mower id produces a readable message rather than a CHECK violation surfacing as a 500.
   */
  if (machine.category !== 'truck' && machine.category !== 'skid_steer') {
    return err({
      code: 'EQUIPMENT_HAS_NO_ODOMETER',
      message: 'That machine has no odometer. Readings are kept for trucks and skid steers.',
    })
  }

  /**
   * A SOLD OR RETIRED MACHINE TAKES NO NEW READINGS. Its history survives (the FK is `restrict`),
   * but nobody drove the truck that was sold in March, so a reading dated after the sale is a data
   * error rather than a record. `in_repair` IS permitted: a truck in the shop still has a dash, and
   * this is exactly when a shop-loaner note gets written.
   */
  if (machine.status !== 'active' && machine.status !== 'in_repair') {
    return err({
      code: 'EQUIPMENT_NOT_IN_SERVICE',
      message: 'That machine is no longer in service, so it takes no new readings.',
    })
  }

  const source = 'manual' as const

  /**
   * THE UPSERT. `onConflictDoUpdate` on `(equipment_id, log_date)`.
   *
   * WHY A COALESCE RATHER THAN A FLAT OVERWRITE on the two readings. The form legitimately submits
   * ONE reading — start in the morning, end at night — and a flat `set` would null out the morning's
   * start when the evening's end arrives, destroying the self-contained row the whole design rests
   * on. So an absent reading LEAVES the stored one alone, and an explicitly supplied one replaces it.
   *
   * The trade this accepts: a reading cannot be CLEARED back to null through this action. That is
   * the right direction to be wrong in for a tax record — correcting a wrong number means entering
   * the right one, and deleting a reading entirely is an office job that no crew screen offers.
   */
  const startProvided = startMiles !== null
  const endProvided = endMiles !== null

  const rows = await db
    .insert(equipmentDailyLogs)
    .values({
      equipmentId,
      equipmentCategory: machine.category,
      logDate,
      odometerStartMiles: startMiles,
      odometerStartSource: startProvided ? source : null,
      odometerEndMiles: endMiles,
      odometerEndSource: endProvided ? source : null,
      note,
      recordedByUserId: auth.data.session.userId,
    })
    .onConflictDoUpdate({
      target: [equipmentDailyLogs.equipmentId, equipmentDailyLogs.logDate],
      set: {
        odometerStartMiles: startProvided
          ? startMiles
          : sql`${equipmentDailyLogs.odometerStartMiles}`,
        odometerStartSource: startProvided ? source : sql`${equipmentDailyLogs.odometerStartSource}`,
        odometerEndMiles: endProvided ? endMiles : sql`${equipmentDailyLogs.odometerEndMiles}`,
        odometerEndSource: endProvided ? source : sql`${equipmentDailyLogs.odometerEndSource}`,
        // A submitted blank note does NOT erase an existing one, for the same reason as a reading:
        // the note is usually where the shop-loaner explanation lives.
        note: note === null ? sql`${equipmentDailyLogs.note}` : note,
        recordedByUserId: auth.data.session.userId,
        updatedAt: new Date(),
      },
    })
    .returning({ id: equipmentDailyLogs.id, createdAt: equipmentDailyLogs.createdAt, updatedAt: equipmentDailyLogs.updatedAt })

  const row = rows[0]

  // An UPDATE is distinguishable from an INSERT by the two timestamps: `created_at` keeps its
  // original default while `updated_at` was just set. Compared rather than tracked separately
  // because `onConflictDoUpdate` returns the row either way with no flag of its own.
  const wasUpdate =
    row !== undefined && row.createdAt.getTime() !== row.updatedAt.getTime()

  // '/today' is the crew banner; '/equipment' is the office fleet list where the gap report lives.
  revalidatePath('/today')
  revalidatePath('/equipment')

  return ok({ equipmentId, logDate, wasUpdate })
}
