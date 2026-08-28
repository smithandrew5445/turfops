import { describe, expect, it } from 'vitest'

import {
  MIN_SAMPLE_FOR_RATE,
  fastestAndSlowest,
  rateOrSuppressed,
  type MachineRate,
} from './job-costing-view-model'

// THE HONESTY RULES, TESTED. Everything in this file is about the report REFUSING to quote a number
// it cannot support — which is the property most likely to be quietly removed by someone tidying up a
// "pointless" null check, and the property ADR-0014 exists to protect.

function machine(overrides: Partial<MachineRate> = {}): MachineRate {
  return {
    equipmentId: 'e1',
    label: '52" Toro',
    deckWidthInches: 52,
    crewName: 'Crew A',
    visits: 21,
    laborHours: 30.21,
    thousandSqFt: 179.4,
    hoursPer1000SqFt: 0.168,
    ...overrides,
  }
}

describe('rateOrSuppressed', () => {
  it('divides when the sample is large enough', () => {
    expect(rateOrSuppressed(30.21, 179.4, 21)).toBeCloseTo(0.1684, 4)
  })

  it('suppresses below the threshold, even with a perfectly computable rate', () => {
    // The numbers here divide fine. Suppression is about the SAMPLE, not the arithmetic — at n=1 a
    // rate is one good day, and a rate that renders is a rate that gets quoted.
    expect(rateOrSuppressed(2, 10, MIN_SAMPLE_FOR_RATE - 1)).toBeNull()
  })

  it('shows a rate exactly AT the threshold', () => {
    // The boundary in both directions, because an off-by-one here silently changes what the whole
    // report is willing to say.
    expect(rateOrSuppressed(2, 10, MIN_SAMPLE_FOR_RATE)).toBe(0.2)
  })

  it('refuses to divide by zero rather than returning Infinity', () => {
    // Revenue with no recorded hours is a data error. `Infinity` would sort to the TOP of the ranked
    // crew list and read as the best performer in the company.
    expect(rateOrSuppressed(4165, 0, 16)).toBeNull()
  })

  it('refuses a negative denominator', () => {
    // Not reachable from current data, but a sum over a column that later permits corrections could
    // produce one, and a negative rate is worse than an absent one.
    expect(rateOrSuppressed(100, -5, 16)).toBeNull()
  })
})

describe('fastestAndSlowest', () => {
  it('pairs the two machines and expresses the gap against the faster one', () => {
    // The live demo figures: Crew A's 52" Toro against its 36" walk-behind. The direction matters —
    // "the small deck takes 19% longer", not "the big deck saves 16%".
    const pair = fastestAndSlowest([
      machine({ equipmentId: 'toro', hoursPer1000SqFt: 0.168 }),
      machine({ equipmentId: 'walk', label: '36" walk-behind', hoursPer1000SqFt: 0.2 }),
    ])

    expect(pair?.faster.equipmentId).toBe('toro')
    expect(pair?.slower.equipmentId).toBe('walk')
    expect(pair?.percentDifference).toBeCloseTo(19.05, 2)
  })

  it('returns null when only one machine has a quotable rate', () => {
    // A comparison with one side missing is not a comparison. This is the case on a fleet where a
    // second mower arrived last week.
    expect(
      fastestAndSlowest([
        machine({ hoursPer1000SqFt: 0.168 }),
        machine({ equipmentId: 'new', visits: 2, hoursPer1000SqFt: null }),
      ]),
    ).toBeNull()
  })

  it('returns null for an empty fleet', () => {
    expect(fastestAndSlowest([])).toBeNull()
  })

  it('ignores suppressed rows when selecting the pair', () => {
    // A suppressed row must not become the "slower" side just because null sorts oddly — that would
    // manufacture a comparison out of the row the threshold exists to exclude.
    const pair = fastestAndSlowest([
      machine({ equipmentId: 'toro', hoursPer1000SqFt: 0.168 }),
      machine({ equipmentId: 'walk', hoursPer1000SqFt: 0.2 }),
      machine({ equipmentId: 'new', visits: 1, hoursPer1000SqFt: null }),
    ])

    expect(pair?.slower.equipmentId).toBe('walk')
  })

  it('reports a zero gap for two machines with identical rates', () => {
    // Not null: "these two decks perform the same" is a real and useful answer, and it is the answer
    // that should stop someone buying a third.
    const pair = fastestAndSlowest([
      machine({ equipmentId: 'a', hoursPer1000SqFt: 0.18 }),
      machine({ equipmentId: 'b', hoursPer1000SqFt: 0.18 }),
    ])

    expect(pair?.percentDifference).toBe(0)
  })

  it('returns null when the faster rate is zero', () => {
    // A zero-hour rate cannot be a percentage baseline. Refusing beats emitting Infinity into copy
    // that reads "the small deck takes Infinity% longer".
    expect(
      fastestAndSlowest([
        machine({ equipmentId: 'a', hoursPer1000SqFt: 0 }),
        machine({ equipmentId: 'b', hoursPer1000SqFt: 0.2 }),
      ]),
    ).toBeNull()
  })
})
