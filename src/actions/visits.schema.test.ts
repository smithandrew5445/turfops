import { describe, expect, it } from 'vitest'

import {
  cancelVisitSchema,
  completeVisitSchema,
  createVisitSchema,
  fieldErrorsFrom,
  rescheduleVisitSchema,
  skipVisitSchema,
  startVisitSchema,
} from './visits.schema'

// Boundary validation, tested without a session, a database, or a request. A Server Action is a
// public endpoint (ADR-0002), so every one of these inputs is something a hostile caller can
// actually POST — including the ones "the form would never send".

const VISIT_ID = '11111111-1111-4111-8111-111111111111'
const PROPERTY_ID = '22222222-2222-4222-8222-222222222222'
const DIVISION_ID = '33333333-3333-4333-8333-333333333333'
const KEY = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'

/** The first message for a field, or undefined. */
function fieldError(result: { success: false; error: Parameters<typeof fieldErrorsFrom>[0] }) {
  return fieldErrorsFrom(result.error)
}

describe('startVisitSchema', () => {
  const valid = { visitId: VISIT_ID, idempotencyKey: KEY, arrivalAt: '2026-08-21T13:00:00Z' }

  it('accepts a well-formed start', () => {
    const result = startVisitSchema.safeParse(valid)
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.arrivalAt).toBeInstanceOf(Date)
  })

  it('rejects a non-uuid visit id', () => {
    const result = startVisitSchema.safeParse({ ...valid, visitId: 'not-a-uuid' })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(fieldError(result).visitId).toBeDefined()
  })

  it('rejects a missing idempotency key — a field mutation without one cannot be retried safely', () => {
    const result = startVisitSchema.safeParse({ visitId: VISIT_ID, arrivalAt: valid.arrivalAt })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(fieldError(result).idempotencyKey).toBeDefined()
  })

  it('rejects an oversized idempotency key — it participates in a unique index', () => {
    const result = startVisitSchema.safeParse({ ...valid, idempotencyKey: 'a'.repeat(129) })
    expect(result.success).toBe(false)
  })

  it('rejects an idempotency key with unsafe characters', () => {
    const result = startVisitSchema.safeParse({ ...valid, idempotencyKey: "key'; drop table--" })
    expect(result.success).toBe(false)
  })

  it('rejects an unparseable arrival time', () => {
    const result = startVisitSchema.safeParse({ ...valid, arrivalAt: 'yesterday afternoon' })
    expect(result.success).toBe(false)
  })

  it('rejects a completely non-object payload', () => {
    for (const payload of [null, undefined, 'string', 42, []]) {
      expect(startVisitSchema.safeParse(payload).success).toBe(false)
    }
  })
})

describe('completeVisitSchema', () => {
  const valid = {
    visitId: VISIT_ID,
    idempotencyKey: KEY,
    assignedCrew: 'Crew 2',
    arrivalAt: '2026-08-21T13:00:00Z',
    departureAt: '2026-08-21T14:30:00Z',
    laborHours: '1.50',
  }

  it('accepts a minimal completion', () => {
    const result = completeVisitSchema.safeParse(valid)
    expect(result.success).toBe(true)
    if (!result.success) return
    // Optional money is null, not zero: "not recorded" and "$0" are different facts.
    expect(result.data.revenueMicros).toBeNull()
    expect(result.data.laborHours).toBe('1.50')
  })

  it('rejects a blank crew name, including whitespace-only', () => {
    for (const assignedCrew of ['', '   ']) {
      const result = completeVisitSchema.safeParse({ ...valid, assignedCrew })
      expect(result.success).toBe(false)
      if (result.success) continue
      expect(fieldError(result).assignedCrew).toBeDefined()
    }
  })

  it('rejects zero and negative labor hours', () => {
    for (const laborHours of ['0', '0.00', '-1']) {
      expect(completeVisitSchema.safeParse({ ...valid, laborHours }).success).toBe(false)
    }
  })

  it('rejects labor hours with more than two decimals — the column is numeric(6,2)', () => {
    expect(completeVisitSchema.safeParse({ ...valid, laborHours: '1.5555' }).success).toBe(false)
  })

  describe('money', () => {
    it('parses a decimal string into bigint microdollars', () => {
      const result = completeVisitSchema.safeParse({ ...valid, revenueMicros: '62.50' })
      expect(result.success).toBe(true)
      if (!result.success) return
      expect(result.data.revenueMicros).toBe(62_500_000n)
    })

    it('preserves sub-cent precision that cents would destroy', () => {
      // A per-sq-ft rate of $0.0035 rounds to 0 or 1 cent — a 3x pricing error.
      const result = completeVisitSchema.safeParse({ ...valid, revenueMicros: '0.0035' })
      expect(result.success).toBe(true)
      if (!result.success) return
      expect(result.data.revenueMicros).toBe(3_500n)
    })

    it('accepts operator formatting with $ and thousands separators', () => {
      const result = completeVisitSchema.safeParse({ ...valid, revenueMicros: '$1,234.56' })
      expect(result.success).toBe(true)
      if (!result.success) return
      expect(result.data.revenueMicros).toBe(1_234_560_000n)
    })

    it('rejects a negative amount — a credit belongs on an invoice, not a visit', () => {
      const result = completeVisitSchema.safeParse({ ...valid, revenueMicros: '-10.00' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(fieldError(result).revenueMicros).toBeDefined()
    })

    it('rejects unparseable money rather than silently billing zero', () => {
      for (const revenueMicros of ['abc', '1.2.3', '--5', 'NaN', '1e6']) {
        expect(
          completeVisitSchema.safeParse({ ...valid, revenueMicros }).success,
          `expected "${revenueMicros}" to be rejected`,
        ).toBe(false)
      }
    })

    it('rejects a JSON number for money — floats never enter money math', () => {
      // 62.5 as a float is exact, but 0.1 is not, and permitting numbers at all is the hole.
      const result = completeVisitSchema.safeParse({ ...valid, revenueMicros: 62.5 })
      expect(result.success).toBe(false)
    })

    it('treats an empty money field as not recorded', () => {
      const result = completeVisitSchema.safeParse({ ...valid, revenueMicros: '' })
      expect(result.success).toBe(true)
      if (!result.success) return
      expect(result.data.revenueMicros).toBeNull()
    })
  })

  it('rejects accumulation with more than one decimal', () => {
    expect(
      completeVisitSchema.safeParse({ ...valid, accumulationInches: '2.55' }).success,
    ).toBe(false)
  })

  it('normalizes an empty note to null rather than an empty string', () => {
    const result = completeVisitSchema.safeParse({ ...valid, crewNote: '   ' })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.crewNote).toBeNull()
  })

  it('rejects an over-long note', () => {
    expect(
      completeVisitSchema.safeParse({ ...valid, crewNote: 'x'.repeat(2_001) }).success,
    ).toBe(false)
  })
})

describe('skipVisitSchema', () => {
  const valid = { visitId: VISIT_ID, idempotencyKey: KEY, reason: 'rain' }

  it('accepts a known skip reason', () => {
    expect(skipVisitSchema.safeParse(valid).success).toBe(true)
  })

  it('rejects a missing reason — a reason is what makes `skipped` honest', () => {
    const result = skipVisitSchema.safeParse({ visitId: VISIT_ID, idempotencyKey: KEY })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(fieldError(result).reason).toBeDefined()
  })

  it('rejects a reason outside the enum, so free text cannot enter the report', () => {
    const result = skipVisitSchema.safeParse({ ...valid, reason: 'it was a bit damp' })
    expect(result.success).toBe(false)
  })

  it('leaves isBillable undefined when absent, so the domain layer can demand an answer', () => {
    const result = skipVisitSchema.safeParse({ ...valid, reason: 'customer_request' })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.isBillable).toBeUndefined()
  })

  it('rejects a non-boolean isBillable', () => {
    expect(skipVisitSchema.safeParse({ ...valid, isBillable: 'yes' }).success).toBe(false)
  })
})

describe('cancelVisitSchema', () => {
  it('accepts a known cancel reason', () => {
    expect(
      cancelVisitSchema.safeParse({ visitId: VISIT_ID, reason: 'scheduling_error' }).success,
    ).toBe(true)
  })

  it('rejects a reason outside the enum', () => {
    expect(cancelVisitSchema.safeParse({ visitId: VISIT_ID, reason: 'oops' }).success).toBe(false)
  })

  it('does NOT accept a caller-supplied canceledByUserId', () => {
    const result = cancelVisitSchema.safeParse({
      visitId: VISIT_ID,
      reason: 'duplicate',
      // A forged actor. It must not survive into the parsed output — the action reads the actor
      // from the session instead, so the audit trail cannot be faked.
      canceledByUserId: '99999999-9999-4999-8999-999999999999',
    })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(Object.hasOwn(result.data, 'canceledByUserId')).toBe(false)
  })
})

describe('rescheduleVisitSchema', () => {
  const valid = { visitId: VISIT_ID, scheduledDate: '2026-08-28', reason: 'rain' }

  it('accepts a well-formed reschedule', () => {
    expect(rescheduleVisitSchema.safeParse(valid).success).toBe(true)
  })

  it('keeps the date a plain string, never a Date', () => {
    const result = rescheduleVisitSchema.safeParse(valid)
    expect(result.success).toBe(true)
    if (!result.success) return
    // Coercing to a Date would introduce a timezone the string never had, and a visit scheduled
    // for "Friday" would land on Thursday west of UTC.
    expect(result.data.scheduledDate).toBe('2026-08-28')
  })

  it('rejects a date that is not YYYY-MM-DD', () => {
    for (const scheduledDate of ['08/28/2026', '2026-8-28', 'tomorrow', '2026-08-28T00:00:00Z']) {
      expect(
        rescheduleVisitSchema.safeParse({ ...valid, scheduledDate }).success,
        `expected "${scheduledDate}" to be rejected`,
      ).toBe(false)
    }
  })

  it('rejects a calendar date that does not exist', () => {
    for (const scheduledDate of ['2026-02-30', '2026-13-01', '2026-00-10']) {
      expect(
        rescheduleVisitSchema.safeParse({ ...valid, scheduledDate }).success,
        `expected "${scheduledDate}" to be rejected`,
      ).toBe(false)
    }
  })

  it('accepts a real leap day', () => {
    expect(
      rescheduleVisitSchema.safeParse({ ...valid, scheduledDate: '2028-02-29' }).success,
    ).toBe(true)
  })
})

describe('createVisitSchema', () => {
  const valid = {
    propertyId: PROPERTY_ID,
    divisionId: DIVISION_ID,
    serviceType: 'mowing',
    scheduledDate: '2026-08-28',
    assignedCrew: 'Crew 1',
  }

  it('accepts a well-formed one-off job', () => {
    expect(createVisitSchema.safeParse(valid).success).toBe(true)
  })

  // TURF-008: scheduled_date, division, and assigned_crew are all required on create.
  it.each(['propertyId', 'divisionId', 'scheduledDate', 'assignedCrew', 'serviceType'] as const)(
    'rejects a create with no %s',
    (field) => {
      const payload: Record<string, unknown> = { ...valid }
      delete payload[field]
      const result = createVisitSchema.safeParse(payload)
      expect(result.success).toBe(false)
      if (result.success) return
      expect(fieldError(result)[field]).toBeDefined()
    },
  )

  it('rejects a service type outside the enum', () => {
    expect(createVisitSchema.safeParse({ ...valid, serviceType: 'hedge_trimming' }).success).toBe(
      false,
    )
  })

  it('strips unknown keys rather than passing them to the insert', () => {
    const result = createVisitSchema.safeParse({
      ...valid,
      // A hostile caller attempting mass assignment: status must come from our code, not theirs.
      status: 'complete',
      laborCostMicros: '0',
      id: VISIT_ID,
    })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(Object.hasOwn(result.data, 'status')).toBe(false)
    expect(Object.hasOwn(result.data, 'laborCostMicros')).toBe(false)
    expect(Object.hasOwn(result.data, 'id')).toBe(false)
  })
})

describe('fieldErrorsFrom', () => {
  it('maps each field to its first message so a form renders one error per input', () => {
    const result = createVisitSchema.safeParse({ propertyId: 'nope', assignedCrew: '' })
    expect(result.success).toBe(false)
    if (result.success) return

    const fields = fieldErrorsFrom(result.error)
    expect(fields.propertyId).toBe('Property is not a valid id.')
    expect(fields.assignedCrew).toBeDefined()
  })

  it('files a whole-payload failure under _form', () => {
    const result = createVisitSchema.safeParse('not an object')
    expect(result.success).toBe(false)
    if (result.success) return
    expect(fieldErrorsFrom(result.error)._form).toBeDefined()
  })
})
