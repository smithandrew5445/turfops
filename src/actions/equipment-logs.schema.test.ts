import { describe, expect, it } from 'vitest'

import { recordEquipmentLogSchema } from './equipment-logs.schema'

// VALIDATION FOR THE DAILY ODOMETER LOG (TURF-060), exercised without a session, a database, or a
// request — which is the reason the schema is a separate module from the action.
//
// Every case here is a rejection the DATABASE would also make, except the future-date bound, which
// Postgres CANNOT make: a future-date CHECK needs a non-immutable function. That one is tested
// hardest, because this file is the only thing enforcing it.

const EQUIPMENT_ID = '3f7c1a52-9c1d-4a1e-8b2f-6d5e4c3b2a10'
const KEY = 'a1b2c3d4e5f6a7b8'

/** Today as 'YYYY-MM-DD', derived rather than hardcoded — a literal would fail the future bound the
 *  day after it was written, which is the seeded-day trap (docs/session-handoff.md) in miniature. */
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function daysFromToday(days: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function validInput(overrides: Record<string, unknown> = {}) {
  return {
    equipmentId: EQUIPMENT_ID,
    idempotencyKey: KEY,
    logDate: today(),
    startMiles: 112_340,
    endMiles: 112_398,
    ...overrides,
  }
}

describe('recordEquipmentLogSchema — the shapes it accepts', () => {
  it('accepts a start and an end reading', () => {
    const parsed = recordEquipmentLogSchema.safeParse(validInput())
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.startMiles).toBe(112_340)
    expect(parsed.data.endMiles).toBe(112_398)
  })

  // All three partial shapes are legal per the ticket's acceptance criteria: "Form accepts start +
  // end, or end only, or start only (all valid for partial logs)".
  it('accepts an end reading alone — the end-of-day-only case', () => {
    const parsed = recordEquipmentLogSchema.safeParse(validInput({ startMiles: '' }))
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.startMiles).toBeNull()
    expect(parsed.data.endMiles).toBe(112_398)
  })

  it('accepts a start reading alone — the crew that logged out without closing the day', () => {
    const parsed = recordEquipmentLogSchema.safeParse(validInput({ endMiles: '' }))
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.startMiles).toBe(112_340)
    expect(parsed.data.endMiles).toBeNull()
  })

  it('accepts equal readings — a truck that did not move is a real record, not a missing one', () => {
    const parsed = recordEquipmentLogSchema.safeParse(
      validInput({ startMiles: 112_340, endMiles: 112_340 }),
    )
    expect(parsed.success).toBe(true)
  })

  it('coerces the string an HTML number input actually sends', () => {
    const parsed = recordEquipmentLogSchema.safeParse(
      validInput({ startMiles: '112340', endMiles: '112398' }),
    )
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.startMiles).toBe(112_340)
  })

  it('treats a blank note as no note rather than an empty note', () => {
    const parsed = recordEquipmentLogSchema.safeParse(validInput({ note: '   ' }))
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.note).toBeNull()
  })

  it('accepts a yesterday-dated log — the overnight crew closing out after midnight', () => {
    const parsed = recordEquipmentLogSchema.safeParse(validInput({ logDate: daysFromToday(-1) }))
    expect(parsed.success).toBe(true)
  })

  it('accepts a reading at the plausibility ceiling but not past it', () => {
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ startMiles: '', endMiles: 2_000_000 })).success,
    ).toBe(true)
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ startMiles: '', endMiles: 2_000_001 })).success,
    ).toBe(false)
  })
})

describe('recordEquipmentLogSchema — what it refuses', () => {
  /** The message for a field, so a test asserts the crew sees something actionable rather than
   *  merely that parsing failed. */
  function messageFor(input: unknown, field: string): string | undefined {
    const parsed = recordEquipmentLogSchema.safeParse(input)
    if (parsed.success) return undefined
    return parsed.error.issues.find((issue) => issue.path.join('.') === field)?.message
  }

  it('refuses a row with NEITHER reading — it looks like a kept record and is not', () => {
    // Mirrors `equipment_daily_logs_at_least_one_reading`. This is the case that would fool the gap
    // report into showing a reading that does not exist.
    const parsed = recordEquipmentLogSchema.safeParse(
      validInput({ startMiles: '', endMiles: '' }),
    )
    expect(parsed.success).toBe(false)
    expect(messageFor(validInput({ startMiles: '', endMiles: '' }), 'endMiles')).toMatch(
      /at least one reading/i,
    )
  })

  it('refuses an end reading below the start — the one hard monotonicity rule', () => {
    // Mirrors `equipment_daily_logs_end_not_before_start`. A negative day corrupts an annual total.
    const input = validInput({ startMiles: 112_400, endMiles: 112_340 })
    expect(recordEquipmentLogSchema.safeParse(input).success).toBe(false)
    expect(messageFor(input, 'endMiles')).toMatch(/cannot be lower/i)
  })

  it('refuses a negative reading', () => {
    expect(recordEquipmentLogSchema.safeParse(validInput({ startMiles: -1 })).success).toBe(false)
  })

  it('refuses a decimal — a dash reads whole miles and the column is an integer', () => {
    const input = validInput({ startMiles: '', endMiles: '112398.5' })
    expect(recordEquipmentLogSchema.safeParse(input).success).toBe(false)
    expect(messageFor(input, 'endMiles')).toMatch(/whole miles/i)
  })

  it('refuses text where a reading belongs', () => {
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ startMiles: '', endMiles: 'about 112k' }))
        .success,
    ).toBe(false)
  })

  it('refuses a malformed id rather than passing it to a query', () => {
    expect(recordEquipmentLogSchema.safeParse(validInput({ equipmentId: 'truck-1' })).success).toBe(
      false,
    )
  })

  it('refuses a missing or malformed retry key', () => {
    expect(recordEquipmentLogSchema.safeParse(validInput({ idempotencyKey: undefined })).success).toBe(
      false,
    )
    expect(recordEquipmentLogSchema.safeParse(validInput({ idempotencyKey: 'short' })).success).toBe(
      false,
    )
    // An unbounded key is a denial-of-service on an index.
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ idempotencyKey: 'a'.repeat(129) })).success,
    ).toBe(false)
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ idempotencyKey: 'has spaces!' })).success,
    ).toBe(false)
  })

  it('refuses a date that does not exist, which the regex alone accepts', () => {
    expect(recordEquipmentLogSchema.safeParse(validInput({ logDate: '2026-02-30' })).success).toBe(
      false,
    )
    expect(recordEquipmentLogSchema.safeParse(validInput({ logDate: '2026-13-01' })).success).toBe(
      false,
    )
  })

  it('refuses a non-ISO date rather than letting Date guess at it', () => {
    expect(recordEquipmentLogSchema.safeParse(validInput({ logDate: '8/27/2026' })).success).toBe(
      false,
    )
  })

  // ---------------------------------------------------------------------------
  // THE BOUND POSTGRES CANNOT ENFORCE
  // ---------------------------------------------------------------------------
  //
  // The ticket refuses a future-date CHECK because it needs a non-immutable function. So these two
  // tests are the ONLY enforcement: without them a typo dates a reading 2027, which then sits ahead
  // of every real row and becomes the prefill source for every later day.

  it('refuses a date far in the future — nothing in the database will catch this', () => {
    const input = validInput({ logDate: daysFromToday(400) })
    expect(recordEquipmentLogSchema.safeParse(input).success).toBe(false)
    expect(messageFor(input, 'logDate')).toMatch(/future/i)
  })

  it('refuses next week, not merely next decade', () => {
    expect(recordEquipmentLogSchema.safeParse(validInput({ logDate: daysFromToday(7) })).success).toBe(
      false,
    )
  })

  it('allows one day of slack for a fast tablet clock', () => {
    // A device an hour ahead at 11pm resolves tomorrow's date. Rejecting that would tell an
    // overnight snow crew their reading is invalid at 4am, which is when they are entering it.
    expect(recordEquipmentLogSchema.safeParse(validInput({ logDate: daysFromToday(1) })).success).toBe(
      true,
    )
  })

  it('refuses a date more than a year old while allowing retroactive paper-log entry', () => {
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ logDate: daysFromToday(-300) })).success,
    ).toBe(true)
    expect(
      recordEquipmentLogSchema.safeParse(validInput({ logDate: daysFromToday(-400) })).success,
    ).toBe(false)
  })

  it('does NOT reject a start above the previous day\'s end — that is a soft flag, not an error', () => {
    // Day-to-day monotonicity is the gap report's job. A per-row schema cannot see another row, and
    // a transposed digit at 8pm must not block a foreman closing out the day (TURF-059: stricter
    // validation trains crews to lie). Nothing about a single submission can express this, which is
    // exactly the point — asserted here so a future "improvement" has to delete a test that says why.
    expect(recordEquipmentLogSchema.safeParse(validInput({ startMiles: 1, endMiles: 2 })).success).toBe(
      true,
    )
  })

  it('never accepts a category from the caller — the composite FK owns that pair', () => {
    const parsed = recordEquipmentLogSchema.safeParse(
      validInput({ equipmentCategory: 'mower_zero_turn' }),
    )
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    // Stripped, not honoured: a caller cannot submit a truck's id under a mower's category and have
    // it reach the insert. The action reads the category from the equipment row instead.
    expect('equipmentCategory' in parsed.data).toBe(false)
  })
})
