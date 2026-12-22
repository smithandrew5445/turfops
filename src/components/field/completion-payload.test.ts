import { describe, expect, it } from 'vitest'

import { completeVisitSchema, startVisitSchema } from '@/actions/visits.schema'

import { MAX_REASON_LENGTH, composeMaterials } from './materials'
import { resolveWhoWasHere, WHO_WAS_HERE_MAX } from './who-was-here'
import { buildCrewNote, laborHoursForCrew } from './visit-progress'

// THE PAYLOAD THE CREW SCREEN BUILDS MUST SATISFY THE SCHEMA IT IS SENT TO (TURF-020).
//
// THE BUG THIS EXISTS TO CATCH, WHICH WAS SHIPPING. `completeVisitSchema` requires `crewSize` — the
// denominator `visits_complete_requires_costing` demands and `visits_labor_hours_reconcile` checks —
// and `VisitActionBar`'s payload did not carry it. So EVERY crew completion was rejected with
// 'Crew size must be a number.': an error about a control that did not exist, on the one screen with
// no way to fix it, after the crew had already left the address.
//
// WHY NO TEST CAUGHT IT, which is the part worth fixing rather than just the bug. The schema had its
// own tests and they passed. The action bar had e2e coverage and it passed — Playwright drives the
// UI, and the UI's Complete button enqueues to the outbox and reports "Saved on this device", which
// is TRUE and is where the e2e assertion stops. The failure happens later, at flush, in a Server
// Action. Both sides were internally consistent and disagreed with each other, and nothing in the
// suite held them in the same hand.
//
// So this file does exactly that and nothing else: it builds the payload the way the component
// builds it, and parses it with the schema the action parses it with. It is a CONTRACT test, and it
// deliberately does not render anything — a component test would have needed a browser, an
// IndexedDB and a provider tree to reach the same assertion.
//
// The duplication is real and intentional: if `buildPayload` changes shape, this file has to change
// too. That is the cost of pinning a contract from the outside, and it is much cheaper than the
// alternative, which was a demo where no crew could close out a stop.

/** The fields the bar sends for a completion, assembled exactly as `buildPayload` assembles them. */
function completionPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const arrivalAt = '2026-08-21T13:30:00.000Z'
  const tapAt = '2026-08-21T14:28:00.000Z'
  const crewSize = 2
  return {
    // The outbox adds these three; the component is refused if it supplies them itself.
    visitId: '9f1d4c8e-3b2a-4f6d-8c1e-5a7b9d0e2f34',
    idempotencyKey: 'b3f1c9a7-2d4e-4a8b-9c0d-1e2f3a4b5c6d',
    workDate: '2026-08-21',

    assignedCrew: 'Crew A',
    arrivalAt,
    departureAt: tapAt,
    crewSize,
    laborHours: laborHoursForCrew(arrivalAt, tapAt, crewSize),
    crewNote: buildCrewNote({
      presetLabels: ['Irrigation head broken'],
      scopeSkippedLabels: [],
      hasScopeSignal: true,
    }),
    // WHAT THEY SPREAD. Null on a mowing stop, which is the untouched case and the common one.
    materialsUsed: composeMaterials(null, null),
    // Null on every stop but the rare no-salt conflict (TURF-028 (d)).
    noSaltExceptionReason: null,
    // '' is what an untouched box sends (TURF-069).
    whoWasHere: resolveWhoWasHere(null, null),
    ...overrides,
  }
}

describe('the completion payload the crew screen builds', () => {
  it('parses against completeVisitSchema', () => {
    const parsed = completeVisitSchema.safeParse(completionPayload())
    // Reported with the issues rather than as a bare boolean: a failure here means a crew cannot
    // close out a stop, and the field name is the entire diagnosis.
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
    expect(parsed.success).toBe(true)
  })

  it('is rejected WITHOUT crewSize — the exact bug that was shipping', () => {
    // Pinned as a positive assertion so nobody "simplifies" `crewSize` back out of the payload on the
    // grounds that the schema would surely catch it. It would, at flush, in production, silently.
    const { crewSize: _omitted, ...withoutCrewSize } = completionPayload()
    const parsed = completeVisitSchema.safeParse(withoutCrewSize)
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toContain('crewSize')
  })

  it('carries labor hours that reflect the whole crew, not the elapsed span', () => {
    // The span is 58 minutes; two people make it 1.93 labor hours. Storing 0.97 would report the
    // stop as half the work it was, which is TURF-020's opening sentence.
    const payload = completionPayload()
    expect(payload.laborHours).toBe('1.93')
  })

  it('parses when the crew never formally started the stop', () => {
    // The bar falls back to the tap instant for `arrivalAt`, giving a zero-length span and '0' labor
    // hours. Legal and honest — but it must still PARSE, or a crew who forgot to tap Start cannot
    // record the work they did.
    const tapAt = '2026-08-21T14:28:00.000Z'
    const parsed = completeVisitSchema.safeParse(
      completionPayload({
        arrivalAt: tapAt,
        departureAt: tapAt,
        laborHours: laborHoursForCrew(tapAt, tapAt, 3),
      }),
    )
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
  })

  it('parses with no crew note, which is the common case', () => {
    // `buildCrewNote` returns null when the crew ticked nothing, and most stops are exactly that.
    const parsed = completeVisitSchema.safeParse(completionPayload({ crewNote: null }))
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
  })

  it.each([1, 20])('parses at the stepper’s bound of %i', (crewSize) => {
    const arrivalAt = '2026-08-21T13:30:00.000Z'
    const departureAt = '2026-08-21T14:28:00.000Z'
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ crewSize, laborHours: laborHoursForCrew(arrivalAt, departureAt, crewSize) }),
    )
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
  })

  it('stores an untouched "who was here" as null, and never requires it', () => {
    const { whoWasHere: _omitted, ...queuedByAnOlderApp } = completionPayload()
    for (const payload of [completionPayload(), queuedByAnOlderApp]) {
      const parsed = completeVisitSchema.safeParse(payload)
      expect(parsed.success && parsed.data.whoWasHere).toBeNull()
    }
  })

  it('accepts the longest "who was here" the box allows, and nothing longer', () => {
    const parse = (length: number) =>
      completeVisitSchema.safeParse(completionPayload({ whoWasHere: 'x'.repeat(length) })).success
    expect(parse(WHO_WAS_HERE_MAX)).toBe(true)
    expect(parse(WHO_WAS_HERE_MAX + 1)).toBe(false)
  })

  it('carries no money field', () => {
    // `revenueMicros` and friends need `visit:write:job_costing`, which a crew does not have, and the
    // outbox refuses them at enqueue. Asserted on the payload too, because the outbox's refusal
    // protects the queue while this protects the shape being queued.
    const payload = completionPayload()
    for (const field of ['revenueMicros', 'materialsCostMicros', 'materialsBilledMicros']) {
      expect(Object.hasOwn(payload, field), field).toBe(false)
    }
  })

  // TIMESTAMP CORRECTION CASES (TURF-059). When the crew fills out the correction form, these values
  // override the defaults. When untouched, the bar falls back to its existing logic.
  it('parses with corrected timestamps from the timestamp correction form', () => {
    // The crew selected "30 min" from the delta presets at 14:28, so arrival is 13:58.
    const correctedArrival = '2026-08-21T13:58:00.000Z'
    const departure = '2026-08-21T14:28:00.000Z'
    const crewSize = 3
    const parsed = completeVisitSchema.safeParse(
      completionPayload({
        arrivalAt: correctedArrival,
        departureAt: departure,
        crewSize,
        laborHours: laborHoursForCrew(correctedArrival, departure, crewSize),
      }),
    )
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
  })

  it('recomputes labor hours when the correction narrows the span', () => {
    // Original span was 58 minutes (13:30 to 14:28). Corrected to 15 minutes (14:13 to 14:28). With 2
    // people, that is 0.5 labor hours (not 1.93).
    const correctedArrival = '2026-08-21T14:13:00.000Z'
    const departure = '2026-08-21T14:28:00.000Z'
    const crewSize = 2
    const payload = completionPayload({
      arrivalAt: correctedArrival,
      departureAt: departure,
      crewSize,
      laborHours: laborHoursForCrew(correctedArrival, departure, crewSize),
    })
    expect(payload.laborHours).toBe('0.5')
  })

  it('recomputes labor hours when the correction widens the span', () => {
    // Corrected to 2 hours (12:28 to 14:28). With 3 people, that is 6.0 labor hours.
    const correctedArrival = '2026-08-21T12:28:00.000Z'
    const departure = '2026-08-21T14:28:00.000Z'
    const crewSize = 3
    const payload = completionPayload({
      arrivalAt: correctedArrival,
      departureAt: departure,
      crewSize,
      laborHours: laborHoursForCrew(correctedArrival, departure, crewSize),
    })
    expect(payload.laborHours).toBe('6')
  })

  it('one-tap completion path still works when correction is untouched', () => {
    // The crew never opened the correction form, so the payload uses the existing defaults: arrival
    // from the visit row (or tap instant), departure from tap instant. This is the MOST IMPORTANT
    // case: correction must be optional, never required.
    const parsed = completeVisitSchema.safeParse(completionPayload())
    expect(parsed.success).toBe(true)
  })
})

describe('the start payload the crew screen builds', () => {
  it('parses against startVisitSchema', () => {
    // Included so this file covers the whole crew write path rather than the one action that broke.
    // A Start that fails validation is the same defect class with a different field name.
    const parsed = startVisitSchema.safeParse({
      visitId: '9f1d4c8e-3b2a-4f6d-8c1e-5a7b9d0e2f34',
      idempotencyKey: 'b3f1c9a7-2d4e-4a8b-9c0d-1e2f3a4b5c6d',
      workDate: '2026-08-21',
      arrivalAt: '2026-08-21T13:30:00.000Z',
    })
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
  })
})

describe('the materials line on the completion payload (TURF-028 capture)', () => {
  // WHY THIS BELONGS IN THIS FILE SPECIFICALLY. `materials.test.ts` proves `composeMaterials` in
  // isolation; what it cannot see is whether the string it produces SURVIVES the schema the action
  // parses with. That is the same gap this whole file exists for — `crewSize` was internally
  // consistent on both sides and rejected in production.
  //
  // The stakes are the same too. `materials_used` had no writer from the field at all, so a crew
  // could not record that they salted, and on a snow visit that is roughly a fifth of the invoice.
  // A payload that carries the field but fails to parse would be the same defect wearing a fix.

  it('parses a composed product-and-quantity line', () => {
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ materialsUsed: composeMaterials('bulk_salt', '~350 lb') }),
    )
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
    expect(parsed.success).toBe(true)
    // AND THE VALUE ARRIVES INTACT. `optionalNote` trims and maps '' to null, so a passing parse is
    // not proof the string survived — this is what pins that the office reads what the crew typed.
    expect(parsed.success && parsed.data.materialsUsed).toBe('Bulk salt · ~350 lb')
  })

  it('parses when the crew recorded nothing, because the field is never required', () => {
    // THE RULING BEING PINNED, not an edge case. `green-thumb` called materials mandatory for billing;
    // `field-scout` ruled it must never block Complete, because "we salted, don't remember how much"
    // has to be sayable and a blocked completion loses the arrival and departure timestamps travelling
    // beside it — which on a snow visit ARE the liability record. Incomplete beats blocked.
    const parsed = completeVisitSchema.safeParse(completionPayload({ materialsUsed: null }))
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.materialsUsed).toBeNull()
  })

  it('parses a product with no quantity', () => {
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ materialsUsed: composeMaterials('bagged_salt', null) }),
    )
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.materialsUsed).toBe('Bagged salt')
  })

  it('parses the longest line the capture can produce', () => {
    // `composeMaterials` truncates at 500 and `materialsUsed` is `optionalNote(500)`. Those two
    // numbers agreeing is the whole reason a stuck key does not cost a crew their timestamps — so it
    // is asserted rather than left as two constants that happen to match today.
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ materialsUsed: composeMaterials('bulk_salt', 'x'.repeat(900)) }),
    )
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
    expect(parsed.success).toBe(true)
  })
})

describe('the no-salt exception reason on the completion payload (TURF-028 (d))', () => {
  it('parses a reason alongside the materials line', () => {
    const parsed = completeVisitSchema.safeParse(
      completionPayload({
        materialsUsed: composeMaterials('bulk_salt', '~200 lb'),
        noSaltExceptionReason: 'Sheet ice on the front walk, safety call.',
      }),
    )
    expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([])
    expect(parsed.success).toBe(true)
    // BOTH ARRIVE, and separately. The reason is its own column precisely so a long quantity cannot
    // truncate it away — a passing parse that merged them would defeat the point.
    expect(parsed.success && parsed.data.materialsUsed).toBe('Bulk salt · ~200 lb')
    expect(parsed.success && parsed.data.noSaltExceptionReason).toBe(
      'Sheet ice on the front walk, safety call.',
    )
  })

  it('parses when no reason was given, because it is never required', () => {
    // THE RULING PINNED. (d) asked for a REQUIRED reason; requiring it here would reject the whole
    // completion and lose the arrival and departure timestamps travelling with it — the snow liability
    // record — over a missing sentence. The requirement is enforced on the office worklist instead.
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ materialsUsed: composeMaterials('bulk_salt', '~200 lb') }),
    )
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.noSaltExceptionReason).toBeNull()
  })

  it('rejects a reason longer than the input allows', () => {
    // The input caps at MAX_REASON_LENGTH and so does the schema. Asserting the schema half means a
    // caller bypassing the UI cannot write a 2,000-character essay into a column the office reads as
    // one sentence.
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ noSaltExceptionReason: 'x'.repeat(MAX_REASON_LENGTH + 1) }),
    )
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toContain(
      'noSaltExceptionReason',
    )
  })

  it('accepts a reason exactly at the limit', () => {
    // The boundary in the other direction, so an off-by-one cannot silently reject the longest thing
    // the input let the crew type.
    const parsed = completeVisitSchema.safeParse(
      completionPayload({ noSaltExceptionReason: 'x'.repeat(MAX_REASON_LENGTH) }),
    )
    expect(parsed.success).toBe(true)
  })
})
