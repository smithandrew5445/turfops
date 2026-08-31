import { describe, expect, it } from 'vitest'

import {
  sortExceptions,
  unexplainedCount,
  type NoSaltException,
} from './no-salt-exception-view-model'

function row(overrides: Partial<NoSaltException> = {}): NoSaltException {
  return {
    visitId: 'v1',
    propertyId: 'p1',
    addressLine1: '2207 Birch Hollow Way',
    customerName: 'Renata Cofield',
    scheduledDate: '2026-01-13',
    crewName: 'Crew B',
    materialsUsed: 'Bulk salt · ~200 lb',
    exceptionReason: null,
    permitted: 'customer_supplies_own',
    ...overrides,
  }
}

describe('unexplainedCount', () => {
  it('counts only the rows with no reason', () => {
    expect(
      unexplainedCount([
        row({ visitId: 'a' }),
        row({ visitId: 'b', exceptionReason: 'Sheet ice on the walk' }),
        row({ visitId: 'c' }),
      ]),
    ).toBe(2)
  })

  it('is zero when every application was explained', () => {
    // THE STATE THE LIST EXISTS TO REACH. It must be distinguishable from "no applications at all",
    // because the panel says something different in each case.
    expect(unexplainedCount([row({ exceptionReason: 'Freezing rain, safety call' })])).toBe(0)
  })

  it('treats an empty string as explained, because the query never produces one', () => {
    // Documenting the boundary rather than defending it: `optionalNote` maps '' to null before the
    // column is written, so '' cannot reach here. If it ever did, the honest reading is that somebody
    // typed something, and the panel showing an empty quote is a better failure than silently
    // reclassifying the row as work.
    expect(unexplainedCount([row({ exceptionReason: '' })])).toBe(0)
  })

  it('is zero for an empty list', () => {
    expect(unexplainedCount([])).toBe(0)
  })
})

describe('sortExceptions', () => {
  it('puts every unexplained row above every explained one', () => {
    // THE WHOLE POINT OF THE ORDERING. This is a worklist: a season of explained applications must not
    // bury the two that need a phone call, which is what pure date ordering would do.
    const sorted = sortExceptions([
      row({ visitId: 'old-explained', scheduledDate: '2026-02-04', exceptionReason: 'Ice' }),
      row({ visitId: 'unexplained', scheduledDate: '2026-01-13' }),
    ])

    expect(sorted.map((entry) => entry.visitId)).toEqual(['unexplained', 'old-explained'])
  })

  it('orders newest first within each group, because the answer decays', () => {
    // A crew asked today about last night remembers; asked in April about January, they do not. So the
    // rows most likely to still be answerable sit at the top of the actionable group.
    const sorted = sortExceptions([
      row({ visitId: 'jan', scheduledDate: '2026-01-13' }),
      row({ visitId: 'feb', scheduledDate: '2026-02-04' }),
      row({ visitId: 'dec', scheduledDate: '2025-12-22' }),
    ])

    expect(sorted.map((entry) => entry.visitId)).toEqual(['feb', 'jan', 'dec'])
  })

  it('sorts dates as strings without constructing a Date', () => {
    // 'YYYY-MM-DD' compares correctly lexicographically, and a calendar date has no timezone — parsing
    // one into a Date would apply the runtime's, which is the class of bug docs/standards.md § Money
    // and time exists to prevent. Crossing a year boundary is where a naive comparison would break.
    const sorted = sortExceptions([
      row({ visitId: 'jan-2026', scheduledDate: '2026-01-02' }),
      row({ visitId: 'dec-2025', scheduledDate: '2025-12-31' }),
    ])

    expect(sorted.map((entry) => entry.visitId)).toEqual(['jan-2026', 'dec-2025'])
  })

  it('breaks a same-day tie deterministically', () => {
    // Two applications on one day is realistic (a morning push and an afternoon re-salt) and the order
    // must not shuffle between page loads — an office reader scanning a list that reorders itself
    // cannot tell whether the data changed.
    const input = [
      row({ visitId: 'bbb', scheduledDate: '2026-01-13' }),
      row({ visitId: 'aaa', scheduledDate: '2026-01-13' }),
    ]

    expect(sortExceptions(input).map((entry) => entry.visitId)).toEqual(['aaa', 'bbb'])
    expect(sortExceptions([...input].reverse()).map((entry) => entry.visitId)).toEqual([
      'aaa',
      'bbb',
    ])
  })

  it('does not mutate the array it was given', () => {
    // The caller renders from the query's result. Mutating it would reorder a list under React
    // mid-render, which is the same rule `reorderedIds` follows.
    const input = [
      row({ visitId: 'explained', exceptionReason: 'Ice' }),
      row({ visitId: 'unexplained' }),
    ]
    sortExceptions(input)
    expect(input.map((entry) => entry.visitId)).toEqual(['explained', 'unexplained'])
  })

  it('returns an empty list unchanged', () => {
    expect(sortExceptions([])).toEqual([])
  })
})
