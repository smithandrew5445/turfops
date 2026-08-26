import { describe, expect, it } from 'vitest'
import {
  CANCEL_REASONS,
  SKIP_REASONS,
  SPAN_GRACE_HOURS,
  VISIT_STATUSES,
  canTransition,
  isSkipReasonBillable,
  isTerminalStatus,
  legalTransitionsFrom,
  transitionVisitStatus,
  validateVisitSpan,
  type CancelDetails,
  type CompletionDetails,
  type SkipReason,
  type TransitionInput,
  type VisitStatus,
} from './status'

const ARRIVAL = new Date('2026-06-09T13:30:00Z')
const DEPARTURE = new Date('2026-06-09T14:15:00Z')

function completion(overrides: Partial<CompletionDetails> = {}): CompletionDetails {
  return {
    assignedCrew: 'Crew 2',
    arrivalAt: ARRIVAL,
    departureAt: DEPARTURE,
    laborHours: 1.5,
    // TWO PEOPLE, and the number is not arbitrary: the window above is 45 minutes, so 1.5 labour
    // hours is exactly 0.75h x 2. A default of 1 would make the baseline fixture violate
    // `visits_labor_hours_reconcile` and every unrelated test would fail for the wrong reason.
    crewSize: 2,
    revenueMicros: 62_500_000n,
    ...overrides,
  }
}

function cancel(overrides: Partial<CancelDetails> = {}): CancelDetails {
  return {
    reason: 'crew_unavailable',
    canceledByUserId: '9f1c1f6e-0000-4000-8000-000000000001',
    ...overrides,
  }
}

// Every transition the domain rules declare legal, and the input each one requires.
const LEGAL: ReadonlyArray<{ from: VisitStatus; input: TransitionInput }> = [
  { from: 'scheduled', input: { to: 'in_progress' } },
  { from: 'scheduled', input: { to: 'skipped', skip: { reason: 'rain' } } },
  { from: 'scheduled', input: { to: 'canceled', cancel: cancel() } },
  { from: 'in_progress', input: { to: 'complete', completion: completion() } },
  // A crew that has STARTED can still abandon the visit: the truck stopping is not a commitment,
  // and the ice under the snow is only visible from the driveway. 5-15 times in one snow night
  // (green-thumb), and without it a crew at 3am can neither skip nor cancel.
  { from: 'in_progress', input: { to: 'skipped', skip: { reason: 'unsafe_conditions' } } },
  { from: 'in_progress', input: { to: 'canceled', cancel: cancel() } },
]

// A valid input for every target, so an illegal-transition test fails on the transition
// itself and never on missing details.
function inputFor(to: VisitStatus): TransitionInput | null {
  if (to === 'in_progress') return { to: 'in_progress' }
  if (to === 'complete') return { to: 'complete', completion: completion() }
  if (to === 'skipped') return { to: 'skipped', skip: { reason: 'rain' } }
  if (to === 'canceled') return { to: 'canceled', cancel: cancel() }
  return null // `scheduled` is never a transition target
}

describe('legal transitions', () => {
  for (const { from, input } of LEGAL) {
    it(`allows ${from} -> ${input.to}`, () => {
      const result = transitionVisitStatus(from, input)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.data.status).toBe(input.to)
    })
  }

  it('covers exactly the six transitions the domain rules list', () => {
    const derived = VISIT_STATUSES.flatMap((from) =>
      legalTransitionsFrom(from).map((to) => `${from}->${to}`),
    ).sort()

    expect(derived).toEqual(
      [
        'in_progress->canceled',
        'in_progress->complete',
        // A crew that has STARTED can still abandon: the truck stopping is not a commitment, and
        // the ice under the snow is only visible once you are standing on it. 5-15 times in one
        // snow night (green-thumb). Without it a crew at 3am can neither skip nor cancel.
        'in_progress->skipped',
        'scheduled->canceled',
        'scheduled->in_progress',
        'scheduled->skipped',
      ].sort(),
    )
  })
})

describe('illegal transitions', () => {
  const legalPairs = new Set(LEGAL.map(({ from, input }) => `${from}->${input.to}`))

  // Exhaustive: every from/to pair in the enum that is not in the legal set must be
  // rejected. Adding a status to the enum automatically adds cases here.
  for (const from of VISIT_STATUSES) {
    for (const to of VISIT_STATUSES) {
      const input = inputFor(to)
      if (input === null) continue
      if (legalPairs.has(`${from}->${to}`)) continue

      it(`rejects ${from} -> ${to}`, () => {
        const result = transitionVisitStatus(from, input)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(['VISIT_ILLEGAL_TRANSITION', 'VISIT_TERMINAL_STATE', 'VISIT_TRANSITION_NO_OP']).toContain(
          result.error.code,
        )
      })
    }
  }

  it('rejects a transition into scheduled, which is only ever an initial state', () => {
    // `scheduled` is absent from every LEGAL_TRANSITIONS target list, so no TransitionInput
    // can name it. This asserts that fact structurally rather than by calling the function.
    for (const from of VISIT_STATUSES) {
      expect(legalTransitionsFrom(from)).not.toContain('scheduled')
    }
  })

  it('names the terminal state when refusing to reopen a complete visit', () => {
    const result = transitionVisitStatus('complete', { to: 'in_progress' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_TERMINAL_STATE')
    expect(result.error.message).toContain('complete')
  })

  it('refuses skipped -> scheduled by refusing to leave a terminal state at all', () => {
    for (const to of ['in_progress', 'complete', 'canceled'] as const) {
      const input = inputFor(to)
      expect(input).not.toBeNull()
      if (input === null) continue
      const result = transitionVisitStatus('skipped', input)
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.code).toBe('VISIT_TERMINAL_STATE')
    }
  })

  it('rejects a no-op transition to the same status', () => {
    const result = transitionVisitStatus('in_progress', { to: 'in_progress' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_TRANSITION_NO_OP')
  })
})

describe('terminal states', () => {
  it.each(['complete', 'skipped', 'canceled'] as const)('%s is terminal', (status) => {
    expect(isTerminalStatus(status)).toBe(true)
    expect(legalTransitionsFrom(status)).toEqual([])
  })

  it.each(['scheduled', 'in_progress'] as const)('%s is not terminal', (status) => {
    expect(isTerminalStatus(status)).toBe(false)
    expect(legalTransitionsFrom(status).length).toBeGreaterThan(0)
  })
})

describe('canTransition agrees with transitionVisitStatus', () => {
  for (const from of VISIT_STATUSES) {
    for (const to of VISIT_STATUSES) {
      const input = inputFor(to)
      if (input === null) continue
      it(`${from} -> ${to}`, () => {
        const result = transitionVisitStatus(from, input)
        expect(canTransition(from, to)).toBe(result.ok)
      })
    }
  }
})

describe('completion requires job-costing data', () => {
  const inProgress = 'in_progress' as const

  it('accepts null revenue for a seasonal flat contract where the push is not separately billed', () => {
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ revenueMicros: null }),
    })
    expect(result.ok).toBe(true)
  })

  it.each([
    ['assignedCrew', { assignedCrew: '   ' }],
    // NOT laborHours: 0 — a 4-minute salt pass truncates to zero and is honest (green-thumb).
    ['laborHours', { laborHours: -2 }],
    ['revenueMicros', { revenueMicros: -1n }],
    ['revenueMicros', { revenueMicros: 62.5 as unknown as bigint }],
  ])('rejects completion with a bad %s', (field, overrides) => {
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion(overrides as Partial<CompletionDetails>),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_COMPLETION_INCOMPLETE')
    expect(result.error.fields?.[field]).toBeDefined()
  })

  it('rejects a departure before arrival, which would produce negative labor hours', () => {
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ arrivalAt: DEPARTURE, departureAt: ARRIVAL }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.departureAt).toContain('before arrival')
  })

  it('allows a zero-length visit, since foremen round arrival and departure to the nearest five minutes', () => {
    // The 4-minute salt pass, which is the commonest short visit in the trade: the times round to
    // the same minute and the span reads zero, but two people were genuinely there for a few
    // minutes. `SPAN_GRACE_HOURS` exists precisely so this honest record is not a validation error.
    //
    // `laborHours` is overridden alongside the span, and it has to be. The fixture default is 1.50 —
    // correct for the 45-minute default window and IMPOSSIBLE in a zero-minute one, since two people
    // cannot work 1.5 hours in no time at all. Before TURF-020 nothing noticed, because nothing
    // related the hours to the span; this test previously passed while asserting a physically
    // impossible record was acceptable.
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ arrivalAt: ARRIVAL, departureAt: ARRIVAL, laborHours: 0.13 }),
    })
    expect(result.ok).toBe(true)
  })

  it('REJECTS hours no crew could have worked in the recorded window (TURF-020)', () => {
    // The ticket's own scenario: 6.00 labour hours where the timestamps say one person was on site
    // for 45 minutes. Before crew size existed this stored happily and quietly corrupted revenue
    // per worker-hour for that crew's whole week.
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ laborHours: 6, crewSize: 1 }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.laborHours).toContain('could work between the arrival and departure')
  })

  it('accepts those same hours once the headcount explains them', () => {
    // Both directions, so the guard cannot pass by rejecting everything. 45 minutes x 8 people is
    // 6.0 worker-hours — a big spring cleanup crew on one property, and entirely legitimate.
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ laborHours: 6, crewSize: 8 }),
    })
    expect(result.ok).toBe(true)
  })

  it('requires a crew size at all, because it is the denominator', () => {
    for (const crewSize of [0, -1, 21, 2.5]) {
      const result = transitionVisitStatus(inProgress, {
        to: 'complete',
        completion: completion({ crewSize }),
      })
      expect(result.ok, `crewSize ${crewSize}`).toBe(false)
      if (result.ok) return
      expect(result.error.fields?.crewSize).toBe('Record how many people were on site.')
    }
  })

  it('rejects an invalid date rather than storing NaN', () => {
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ arrivalAt: new Date('not a date') }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.arrivalAt).toBeDefined()
  })

  it('ACCEPTS zero labor hours, and applies no floor', () => {
    // The 4-minute salt-only de-ice pass is the commonest short visit in this trade, and twenty of
    // them happen in one freezing-rain night. Start and Complete inside the same minute truncates
    // to 0.00 — an honest measurement, not a mis-tap.
    //
    // The floor is the part that matters: rounding those twenty up to a quarter hour each stores
    // 5.0 labor hours against 1.2 worked, divides revenue-per-worker-hour by four for the night,
    // and leads the owner to drop the highest-margin work in the business. Stored labor time is a
    // measurement, never adjusted to make billing convenient — minimum and trip charges live on
    // the agreement (green-thumb).
    for (const laborHours of [0, 0.07, 0.13]) {
      const result = transitionVisitStatus(inProgress, {
        to: 'complete',
        completion: completion({ laborHours }),
      })
      expect(result.ok, String(laborHours)).toBe(true)
    }
  })

  it('still rejects negative labor hours', () => {
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ laborHours: -0.5 }),
    })
    expect(result.ok).toBe(false)
  })

  it('reports every missing costing field at once so the crew fixes one form, not five', () => {
    const result = transitionVisitStatus(inProgress, {
      to: 'complete',
      completion: completion({ assignedCrew: '', laborHours: -2, revenueMicros: -5n }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.keys(result.error.fields ?? {}).sort()).toEqual([
      'assignedCrew',
      'laborHours',
      'revenueMicros',
    ])
  })
})

describe('skip reason and billability', () => {
  const NEVER_BILLABLE: readonly SkipReason[] = [
    'rain',
    'snow_below_trigger',
    'equipment_failure',
    'unsafe_conditions',
  ]
  const CONTEXT_DEPENDENT: readonly SkipReason[] = ['customer_request', 'gate_locked_no_access']

  it('classifies every skip reason in the enum', () => {
    expect([...NEVER_BILLABLE, ...CONTEXT_DEPENDENT].sort()).toEqual([...SKIP_REASONS].sort())
  })

  it.each(NEVER_BILLABLE)('forces is_billable false for %s', (reason) => {
    expect(isSkipReasonBillable(reason)).toBe(false)
    const result = transitionVisitStatus('scheduled', { to: 'skipped', skip: { reason } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.isBillable).toBe(false)
    expect(result.data.skipReason).toBe(reason)
  })

  it.each(NEVER_BILLABLE)('rejects an attempt to bill a visit skipped for %s', (reason) => {
    const result = transitionVisitStatus('scheduled', {
      to: 'skipped',
      skip: { reason, isBillable: true },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_SKIP_NOT_BILLABLE')
  })

  it.each(NEVER_BILLABLE)('ignores a redundant isBillable false for %s', (reason) => {
    const result = transitionVisitStatus('scheduled', {
      to: 'skipped',
      skip: { reason, isBillable: false },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.isBillable).toBe(false)
  })

  it.each(CONTEXT_DEPENDENT)('requires an explicit billability decision for %s', (reason) => {
    expect(isSkipReasonBillable(reason)).toBe(true)
    const result = transitionVisitStatus('scheduled', { to: 'skipped', skip: { reason } })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_SKIP_BILLABILITY_REQUIRED')
  })

  it.each(CONTEXT_DEPENDENT)('honors both billability answers for %s', (reason) => {
    for (const isBillable of [true, false]) {
      const result = transitionVisitStatus('scheduled', {
        to: 'skipped',
        skip: { reason, isBillable },
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.data.isBillable).toBe(isBillable)
    }
  })

  it('rejects a skip with no reason at all', () => {
    const result = transitionVisitStatus('scheduled', {
      to: 'skipped',
      // A caller crossing the boundary without Zod validation can still pass junk; the
      // domain must not write an unreportable skip.
      skip: { reason: '' as SkipReason },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_SKIP_REASON_REQUIRED')
  })

  it('carries the optional note through and defaults it to null', () => {
    const withNote = transitionVisitStatus('scheduled', {
      to: 'skipped',
      skip: { reason: 'rain', note: '1.4 inches overnight, ground saturated' },
    })
    expect(withNote.ok).toBe(true)
    if (!withNote.ok) return
    expect(withNote.data.skipNote).toBe('1.4 inches overnight, ground saturated')

    const withoutNote = transitionVisitStatus('scheduled', { to: 'skipped', skip: { reason: 'rain' } })
    expect(withoutNote.ok).toBe(true)
    if (!withoutNote.ok) return
    expect(withoutNote.data.skipNote).toBeNull()
  })

  it('never sets cancel fields on a skip', () => {
    const result = transitionVisitStatus('scheduled', { to: 'skipped', skip: { reason: 'rain' } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.cancelReason).toBeNull()
    expect(result.data.canceledByUserId).toBeNull()
  })
})

describe('cancellation', () => {
  it.each(CANCEL_REASONS)('accepts %s with an actor', (reason) => {
    const result = transitionVisitStatus('scheduled', { to: 'canceled', cancel: cancel({ reason }) })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.cancelReason).toBe(reason)
    expect(result.data.canceledByUserId).toBe('9f1c1f6e-0000-4000-8000-000000000001')
  })

  it('requires an actor, because office-versus-crew attribution is the point', () => {
    const result = transitionVisitStatus('scheduled', {
      to: 'canceled',
      cancel: cancel({ canceledByUserId: '  ' }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_CANCEL_ACTOR_REQUIRED')
  })

  it('rejects a cancel with no reason', () => {
    const result = transitionVisitStatus('scheduled', {
      to: 'canceled',
      cancel: cancel({ reason: 'because' as CancelDetails['reason'] }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_CANCEL_REASON_REQUIRED')
  })

  it('never sets skip fields or a billability flag on a cancel', () => {
    const result = transitionVisitStatus('scheduled', { to: 'canceled', cancel: cancel() })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.skipReason).toBeNull()
    expect(result.data.skipNote).toBeNull()
    expect(result.data.isBillable).toBeNull()
  })
})

describe('validateVisitSpan (TURF-059 extraction)', () => {
  it('accepts a valid span/hours/crew-size combination', () => {
    // 45 minutes x 2 people = 1.5 labor hours
    const result = validateVisitSpan({
      arrivalAt: ARRIVAL,
      departureAt: DEPARTURE,
      laborHours: 1.5,
      crewSize: 2,
    })
    expect(result.ok).toBe(true)
  })

  it('rejects departure before arrival', () => {
    const result = validateVisitSpan({
      arrivalAt: DEPARTURE,
      departureAt: ARRIVAL,
      laborHours: 1.5,
      crewSize: 2,
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.departureAt).toContain('before arrival')
  })

  it('rejects negative labor hours', () => {
    const result = validateVisitSpan({
      arrivalAt: ARRIVAL,
      departureAt: DEPARTURE,
      laborHours: -0.5,
      crewSize: 2,
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.laborHours).toContain('negative')
  })

  it('rejects an invalid crew size', () => {
    for (const crewSize of [0, -1, 21, 2.5]) {
      const result = validateVisitSpan({
        arrivalAt: ARRIVAL,
        departureAt: DEPARTURE,
        laborHours: 1.5,
        crewSize,
      })
      expect(result.ok, `crewSize ${crewSize}`).toBe(false)
      if (result.ok) return
      expect(result.error.fields?.crewSize).toContain('people')
    }
  })

  it('rejects hours no crew could have worked in the recorded window (the reconciliation)', () => {
    // 45 minutes x 1 person = 0.75 hours maximum. 6.00 is impossible.
    const result = validateVisitSpan({
      arrivalAt: ARRIVAL,
      departureAt: DEPARTURE,
      laborHours: 6,
      crewSize: 1,
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.laborHours).toContain('could work between the arrival and departure')
  })

  it('accepts those same hours once the headcount explains them', () => {
    // 45 minutes x 8 people = 6.0 worker-hours
    const result = validateVisitSpan({
      arrivalAt: ARRIVAL,
      departureAt: DEPARTURE,
      laborHours: 6,
      crewSize: 8,
    })
    expect(result.ok).toBe(true)
  })

  it('accepts zero labor hours with a zero-length span (the 4-minute salt pass)', () => {
    // The span grace allows this: 0 minutes + (5/60) hours = 5 minutes x 2 = 0.166 hours max.
    // 0.13 labor hours is within that.
    const result = validateVisitSpan({
      arrivalAt: ARRIVAL,
      departureAt: ARRIVAL,
      laborHours: 0.13,
      crewSize: 2,
    })
    expect(result.ok).toBe(true)
  })

  it('returns field errors for multiple problems at once', () => {
    const result = validateVisitSpan({
      arrivalAt: DEPARTURE,
      departureAt: ARRIVAL,
      laborHours: -2,
      crewSize: 0,
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.keys(result.error.fields ?? {}).sort()).toEqual([
      'crewSize',
      'departureAt',
      'laborHours',
    ])
  })

  it('is called by resolveCompletion, so completion still validates identically', () => {
    // REGRESSION TEST. The extraction must not change completion behavior.
    const tooManyHours = transitionVisitStatus('in_progress', {
      to: 'complete',
      completion: completion({ laborHours: 6, crewSize: 1 }),
    })
    expect(tooManyHours.ok).toBe(false)
    if (tooManyHours.ok) return
    expect(tooManyHours.error.fields?.laborHours).toContain(
      'could work between the arrival and departure',
    )

    const validHours = transitionVisitStatus('in_progress', {
      to: 'complete',
      completion: completion({ laborHours: 6, crewSize: 8 }),
    })
    expect(validHours.ok).toBe(true)
  })

  it('SPAN_GRACE_HOURS is exported and unchanged, so the DB constraint can reference the same value', () => {
    // Kept as a single definition because the comment on that constant says the schema constraint
    // hardcodes the same 5.0/60.0 and the two must not drift. This assertion protects against a
    // refactor changing the value accidentally.
    expect(SPAN_GRACE_HOURS).toBe(5 / 60)
  })
})
