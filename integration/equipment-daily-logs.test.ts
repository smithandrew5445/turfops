import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createScratchDatabase,
  dropScratchDatabase,
  expectRejectedBy,
  inRolledBackTransaction,
  type Db,
  type Sql,
} from './harness'

// EQUIPMENT DAILY LOGS INTEGRATION TEST (TURF-060). The schema plus the composite FK, the unique
// index making writes idempotent, and each CHECK preventing what it claims to.

let sql: Sql
let db: Db

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
  db = created.db
})

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

/**
 * Create a truck and a skid steer, returning their IDs. Both have odometers (per the category check),
 * so both are valid for logging — but the composite FK prevents logging one as the other.
 */
async function setupEquipment(tx: Sql) {
  const [truck] = await tx<{ id: string }[]>`
    insert into equipment (name, category) values ('Truck 1', 'truck') returning id
  `
  const [skidSteer] = await tx<{ id: string }[]>`
    insert into equipment (name, category) values ('Skid Steer 1', 'skid_steer') returning id
  `
  return { truckId: truck!.id, skidSteerId: skidSteer!.id }
}

describe('composite FK rejects a log for the wrong category', () => {
  it('the composite FK requires the category to match the equipment row', async () => {
    // The composite FK `(equipment_id, equipment_category) → equipment(id, category)` is what makes
    // the denormalised category unable to lie. A log for `category = 'skid_steer'` is rejected
    // if the equipment row says `'truck'`.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // Trying to log a truck as a skid steer — the category in the log does not match the equipment row.
      await expectRejectedBy('equipment_daily_logs_equipment_fk', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
          values (${truckId}, 'skid_steer', '2026-08-22', 12345, 'manual')
        `,
      )
    })
  })

  it('accepts a log when the category matches', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      const rows = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual')
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})

describe('unique index makes the write idempotent', () => {
  it('the second insert for the same (equipment_id, log_date) is an upsert, not a duplicate', async () => {
    // The unique constraint `(equipment_id, log_date)` is the load-bearing one, making the write an
    // idempotent upsert so a double submit at a spinner updates rather than duplicates.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // First insert.
      await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual')
      `

      // Second insert for the same (equipment_id, log_date) is rejected.
      let rejected = false
      try {
        await tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
          values (${truckId}, 'truck', '2026-08-22', 12350, 'manual')
        `
      } catch (error) {
        rejected = true
        expect((error as Error).message).toContain('equipment_daily_logs_equipment_date_unique')
      }
      expect(rejected, 'a duplicate (equipment_id, log_date) was accepted').toBe(true)
    })
  })

  it('an upsert using ON CONFLICT updates the row', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // First insert.
      await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual')
      `

      // Upsert: update the end reading.
      await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-22', 12350, 'manual')
        on conflict (equipment_id, log_date)
        do update set odometer_end_miles = excluded.odometer_end_miles
      `

      // Verify the update took.
      const rows = await tx<{ odometer_end_miles: number }[]>`
        select odometer_end_miles from equipment_daily_logs
        where equipment_id = ${truckId} and log_date = '2026-08-22'
      `
      expect(rows).toHaveLength(1)
      expect(rows[0]!.odometer_end_miles).toBe(12350)
    })
  })
})

describe('check constraints reject what they claim to', () => {
  it('REJECTS a log for a mower, which has no odometer', async () => {
    // `equipment_daily_logs_category_has_odometer`: only trucks and skid steers are permitted.
    await inRolledBackTransaction(sql, async (tx) => {
      // Create a mower (not returned by setupEquipment, which only creates odometer-having equipment).
      const [mower] = await tx<{ id: string }[]>`
        insert into equipment (name, category) values ('61 Z', 'mower_zero_turn') returning id
      `

      await expectRejectedBy('equipment_daily_logs_category_has_odometer', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
          values (${mower!.id}, 'mower_zero_turn', '2026-08-22', 1234, 'manual')
        `,
      )
    })
  })

  it('REJECTS a reading without its source', async () => {
    // `equipment_daily_logs_start_paired` and `equipment_daily_logs_end_paired`: a reading without
    // its source cannot be audited once telematics writes here too.

    // Start reading with no source.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)
      await expectRejectedBy('equipment_daily_logs_start_paired', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_start_miles)
          values (${truckId}, 'truck', '2026-08-22', 12340)
        `,
      )
    })

    // End reading with no source.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)
      await expectRejectedBy('equipment_daily_logs_end_paired', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles)
          values (${truckId}, 'truck', '2026-08-23', 12345)
        `,
      )
    })
  })

  it('accepts a reading paired with its source', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      const rows = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual')
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('REJECTS a log with NO readings at all', async () => {
    // `equipment_daily_logs_at_least_one_reading`: a row with a date, a truck and no number looks
    // like a kept record and is not, and would fool the gap report.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      await expectRejectedBy('equipment_daily_logs_at_least_one_reading', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date)
          values (${truckId}, 'truck', '2026-08-22')
        `,
      )
    })
  })

  it('accepts a log with only a start reading, or only an end reading', async () => {
    // Both are valid for partial logs. End-only is the common case (yesterday's end prefilled as
    // today's start).
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // Start only.
      const start = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_start_miles, odometer_start_source)
        values (${truckId}, 'truck', '2026-08-22', 12340, 'manual')
        returning id
      `
      expect(start).toHaveLength(1)

      // End only.
      const end = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-23', 12345, 'manual')
        returning id
      `
      expect(end).toHaveLength(1)
    })
  })

  it('REJECTS an odometer reading outside plausibility bounds', async () => {
    // `equipment_daily_logs_start_plausible` and `equipment_daily_logs_end_plausible`: catches the
    // extra-digit transposition (typing 123456 instead of 12345).

    // Negative start.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)
      await expectRejectedBy('equipment_daily_logs_start_plausible', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_start_miles, odometer_start_source)
          values (${truckId}, 'truck', '2026-08-22', -1, 'manual')
        `,
      )
    })

    // Start over 2M.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)
      await expectRejectedBy('equipment_daily_logs_start_plausible', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_start_miles, odometer_start_source)
          values (${truckId}, 'truck', '2026-08-23', 2000001, 'manual')
        `,
      )
    })

    // Negative end.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)
      await expectRejectedBy('equipment_daily_logs_end_plausible', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
          values (${truckId}, 'truck', '2026-08-24', -1, 'manual')
        `,
      )
    })

    // End over 2M.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)
      await expectRejectedBy('equipment_daily_logs_end_plausible', () =>
        tx`
          insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
          values (${truckId}, 'truck', '2026-08-25', 2000001, 'manual')
        `,
      )
    })
  })

  it('accepts an odometer reading at the boundaries: 0 and 2M', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // Start at 0.
      const zero = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_start_miles, odometer_start_source)
        values (${truckId}, 'truck', '2026-08-22', 0, 'manual')
        returning id
      `
      expect(zero).toHaveLength(1)

      // End at 2M.
      const ceiling = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-23', 2000000, 'manual')
        returning id
      `
      expect(ceiling).toHaveLength(1)
    })
  })

  it('REJECTS end < start, which is always a typo', async () => {
    // `equipment_daily_logs_end_not_before_start`: the ONE hard monotonicity rule. Both numbers are
    // on the same form in front of the same person, and a negative day corrupts an annual total.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      await expectRejectedBy('equipment_daily_logs_end_not_before_start', () =>
        tx`
          insert into equipment_daily_logs (
            equipment_id, equipment_category, log_date,
            odometer_start_miles, odometer_start_source,
            odometer_end_miles, odometer_end_source
          )
          values (${truckId}, 'truck', '2026-08-22', 12345, 'manual', 12340, 'manual')
        `,
      )
    })
  })

  it('accepts end = start, which is a valid zero-mile day', async () => {
    // The truck sat in the shop all day. Zero miles is a real case and must be accepted.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      const rows = await tx`
        insert into equipment_daily_logs (
          equipment_id, equipment_category, log_date,
          odometer_start_miles, odometer_start_source,
          odometer_end_miles, odometer_end_source
        )
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual', 12345, 'manual')
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('does NOT reject today.start < yesterday.end, which is a soft warning only', async () => {
    // Day-to-day monotonicity is a SOFT WARNING, never a constraint. A per-row CHECK cannot see
    // another row, and a transposed digit at 8pm must not block a foreman. The gap report flags it;
    // the operator fixes it the next morning.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // Yesterday's end.
      await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-21', 12345, 'manual')
      `

      // Today's start is LESS than yesterday's end — a transposed digit, or an unlogged trip.
      // This is accepted by the constraint; the gap report flags it.
      const rows = await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_start_miles, odometer_start_source)
        values (${truckId}, 'truck', '2026-08-22', 12340, 'manual')
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})

describe('the table is a tax record and survives equipment deletion', () => {
  it('REJECTS deleting equipment that has logs, because on delete restrict', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // Create a log.
      await tx`
        insert into equipment_daily_logs (equipment_id, equipment_category, log_date, odometer_end_miles, odometer_end_source)
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual')
      `

      // Try to delete the equipment — restricted.
      let rejected = false
      try {
        await tx`delete from equipment where id = ${truckId}`
      } catch (error) {
        rejected = true
        expect((error as Error).message).toContain('equipment_daily_logs_equipment_id_equipment_id_fk')
      }
      expect(rejected, 'deleting equipment with logs was permitted').toBe(true)
    })
  })

  it('the log references `users` with on delete set null, so the audit answer survives', async () => {
    // Nullable: a backfilled paper log has no actor. `set null` on delete: a departed employee's
    // row must not take the tax record with it.
    await inRolledBackTransaction(sql, async (tx) => {
      const { truckId } = await setupEquipment(tx)

      // Create a user. Role is required (users.role is NOT NULL); assigned_crew and crew_id must
      // both be null for 'office' role per users_non_crew_has_no_assigned_crew.
      const [user] = await tx<{ id: string }[]>`
        insert into users (name, email, role) values ('Foreman A', 'foreman-a@example.com', 'office') returning id
      `

      // Create a log recorded by that user.
      const [log] = await tx<{ id: string }[]>`
        insert into equipment_daily_logs (
          equipment_id, equipment_category, log_date,
          odometer_end_miles, odometer_end_source, recorded_by_user_id
        )
        values (${truckId}, 'truck', '2026-08-22', 12345, 'manual', ${user!.id})
        returning id
      `

      // Delete the user.
      await tx`delete from users where id = ${user!.id}`

      // The log still exists, with recorded_by_user_id set to null.
      const rows = await tx<{ recorded_by_user_id: string | null }[]>`
        select recorded_by_user_id from equipment_daily_logs where id = ${log!.id}
      `
      expect(rows).toHaveLength(1)
      expect(rows[0]!.recorded_by_user_id).toBeNull()
    })
  })
})
