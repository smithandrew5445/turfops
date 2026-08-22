// The pure half of the assignment history (TURF-033): span arithmetic, overlap detection, and the
// gap derivation.
//
// EVERY TEST HERE WOULD CATCH A REAL DEFECT. The two that matter most:
//
//   * `spansOverlap` is the ONLY thing preventing two overlapping closed spans, because the
//     database's `crew_equipment_assignments_one_open_per_equipment` is a PARTIAL unique index over
//     open rows and overlapping closed rows insert cleanly (verified against the live database:
//     10 rows to 11, no error). This ticket ships backdating as a first-class action, and backdating
//     is how an overlap gets created. A false negative here double-attributes a machine and the
//     Slice 6 hours-per-1000-sqft figure silently splits or doubles.
//   * The gap derivation is the thing green-thumb called "the most useful thing in the table". An
//     off-by-one there misreports "mounted 19 weeks", which is the number a capital-allocation
//     decision is made on.

import { describe, expect, it } from 'vitest'

import {
  buildAssignmentTimeline,
  dayAfter,
  dayBefore,
  formatSpanLength,
  inclusiveDays,
  openSpanOf,
  spansOverlap,
  type AssignmentSpan,
} from './assignment-history-view-model'

function span(overrides: Partial<AssignmentSpan> & { id: string }): AssignmentSpan {
  return {
    crewId: '11111111-1111-4111-8111-111111111111',
    crewName: 'Crew A',
    assignedOn: '2026-04-06',
    releasedOn: null,
    reason: null,
    ...overrides,
  }
}

describe('calendar arithmetic is timezone-free', () => {
  it('steps a day forward and back across a month boundary', () => {
    expect(dayAfter('2026-05-31')).toBe('2026-06-01')
    expect(dayBefore('2026-06-01')).toBe('2026-05-31')
  })

  it('steps across a leap day', () => {
    expect(dayAfter('2028-02-28')).toBe('2028-02-29')
    expect(dayAfter('2028-02-29')).toBe('2028-03-01')
  })

  it('steps across a year boundary', () => {
    expect(dayAfter('2025-12-31')).toBe('2026-01-01')
    expect(dayBefore('2026-01-01')).toBe('2025-12-31')
  })

  it('counts inclusively — a one-day assignment is one day, not zero', () => {
    expect(inclusiveDays('2026-04-06', '2026-04-06')).toBe(1)
    expect(inclusiveDays('2026-04-06', '2026-04-07')).toBe(2)
  })

  it('counts the seeded 36" walk-behind span the same as Postgres does', () => {
    // 2026-04-06 to 2026-05-31 inclusive. This is the span whose CLOSING makes the 13% comparison
    // possible, so its length is worth pinning against a hand-checked number.
    expect(inclusiveDays('2026-04-06', '2026-05-31')).toBe(56)
  })

  it('is unaffected by a DST transition inside the span', () => {
    // 2026-03-08 is the US spring-forward. A `Date`-based day count that consulted a local timezone
    // would come back 1 short or long here; anchoring at midnight UTC keeps it exact.
    expect(inclusiveDays('2026-03-07', '2026-03-09')).toBe(3)
  })
})

describe('spansOverlap is the guard the database does not have', () => {
  it('detects the exact backdated overlap verified against the live database', () => {
    // The probe that proved the gap: a second span backdated over the 36" walk-behind's existing
    // 2026-04-06..2026-05-31 row. Postgres accepted it.
    expect(
      spansOverlap(
        { assignedOn: '2026-04-15', releasedOn: '2026-05-15' },
        { assignedOn: '2026-04-06', releasedOn: '2026-05-31' },
      ),
    ).toBe(true)
  })

  it('treats a shared endpoint as an overlap, because that day is double-attributed', () => {
    // Crew A through the 31st and Crew B from the 31st means the 31st belongs to both, and the
    // right-sizing join would count that day's visits twice.
    expect(
      spansOverlap(
        { assignedOn: '2026-04-06', releasedOn: '2026-05-31' },
        { assignedOn: '2026-05-31', releasedOn: '2026-06-30' },
      ),
    ).toBe(true)
  })

  it('allows a clean hand-off — released the 31st, assigned the 1st', () => {
    // This is exactly what `reassignEquipment` writes, and it must NOT be reported as an overlap or
    // every reassignment would be refused.
    expect(
      spansOverlap(
        { assignedOn: '2026-04-06', releasedOn: '2026-05-31' },
        { assignedOn: '2026-06-01', releasedOn: null },
      ),
    ).toBe(false)
  })

  it('an open span overlaps everything from its start onward', () => {
    const open = { assignedOn: '2026-06-01', releasedOn: null }
    expect(spansOverlap(open, { assignedOn: '2026-08-01', releasedOn: '2026-08-10' })).toBe(true)
    // ...and nothing that finished before it began.
    expect(spansOverlap(open, { assignedOn: '2026-04-06', releasedOn: '2026-05-31' })).toBe(false)
  })

  it('two open spans always overlap — the invariant the partial index enforces', () => {
    expect(
      spansOverlap(
        { assignedOn: '2020-01-01', releasedOn: null },
        { assignedOn: '2026-06-01', releasedOn: null },
      ),
    ).toBe(true)
  })

  it('is symmetric — argument order cannot change the answer', () => {
    const a = { assignedOn: '2026-04-06', releasedOn: '2026-05-31' }
    const b = { assignedOn: '2026-05-01', releasedOn: null }
    expect(spansOverlap(a, b)).toBe(spansOverlap(b, a))
  })

  it('detects full containment in both directions', () => {
    const wide = { assignedOn: '2026-01-01', releasedOn: '2026-12-31' }
    const narrow = { assignedOn: '2026-06-01', releasedOn: '2026-06-02' }
    expect(spansOverlap(wide, narrow)).toBe(true)
    expect(spansOverlap(narrow, wide)).toBe(true)
  })
})

describe('the timeline renders gaps as first-class entries', () => {
  it('puts a gap row between two non-contiguous spans, with its length', () => {
    const timeline = buildAssignmentTimeline(
      [
        span({ id: 'a', assignedOn: '2025-10-22', releasedOn: '2026-04-10' }),
        span({ id: 'b', crewName: 'Crew B', assignedOn: '2026-11-01', releasedOn: null }),
      ],
      '2026-12-01',
    )

    expect(timeline.map((entry) => entry.kind)).toEqual(['span', 'gap', 'span'])
    const gap = timeline[1]
    if (gap?.kind !== 'gap') throw new Error('expected a gap')
    // The blade came off on 4/10, so the gap starts 4/11 and ends the day before it went back on.
    expect(gap.gap.from).toBe('2026-04-11')
    expect(gap.gap.to).toBe('2026-10-31')
    expect(gap.gap.days).toBe(204)
    expect(gap.gap.isCurrent).toBe(false)
  })

  it('renders NO gap between contiguous spans — the clean hand-off', () => {
    const timeline = buildAssignmentTimeline(
      [
        span({ id: 'a', assignedOn: '2026-04-06', releasedOn: '2026-05-31' }),
        span({ id: 'b', crewName: 'Crew B', assignedOn: '2026-06-01', releasedOn: null }),
      ],
      '2026-08-21',
    )
    expect(timeline.map((entry) => entry.kind)).toEqual(['span', 'span'])
  })

  it('closes with a CURRENT gap when the last span is closed — the V-plow case', () => {
    // The seeded 9' V-plow: released 2026-04-10 with no open row. Without the trailing gap the
    // history ends in April and says nothing about the four months since, which is exactly the
    // "mounted 19 weeks" figure going missing.
    const timeline = buildAssignmentTimeline(
      [span({ id: 'a', assignedOn: '2025-10-22', releasedOn: '2026-04-10' })],
      '2026-08-21',
    )

    expect(timeline.map((entry) => entry.kind)).toEqual(['span', 'gap'])
    const gap = timeline[1]
    if (gap?.kind !== 'gap') throw new Error('expected a trailing gap')
    expect(gap.gap.isCurrent).toBe(true)
    expect(gap.gap.from).toBe('2026-04-11')
    expect(gap.gap.to).toBe('2026-08-21')

    // And the span it follows is 171 days — "we owned an $8,000 V-plow and it was mounted 24 weeks".
    const mounted = timeline[0]
    if (mounted?.kind !== 'span') throw new Error('expected a span')
    expect(mounted.days).toBe(171)
    expect(formatSpanLength(mounted.days ?? 0)).toBe('24 weeks')
  })

  it('adds no trailing gap when a span is still open', () => {
    const timeline = buildAssignmentTimeline(
      [span({ id: 'a', assignedOn: '2026-06-01', releasedOn: null })],
      '2026-08-21',
    )
    expect(timeline).toHaveLength(1)
    const only = timeline[0]
    if (only?.kind !== 'span') throw new Error('expected a span')
    expect(only.isOpen).toBe(true)
    // An open span reports NO length. Measured to today it would grow on every page load.
    expect(only.days).toBeNull()
  })

  it('adds no trailing gap on the day after the release, when there is nothing to report yet', () => {
    const timeline = buildAssignmentTimeline(
      [span({ id: 'a', assignedOn: '2026-06-01', releasedOn: '2026-08-21' })],
      '2026-08-21',
    )
    // Released today: the gap would be zero days long, and a "0 days not assigned" row is noise.
    expect(timeline.map((entry) => entry.kind)).toEqual(['span'])
  })

  it('sorts oldest first regardless of the order it is handed', () => {
    const timeline = buildAssignmentTimeline(
      [
        span({ id: 'b', crewName: 'Crew B', assignedOn: '2026-06-01', releasedOn: null }),
        span({ id: 'a', assignedOn: '2026-04-06', releasedOn: '2026-05-31' }),
      ],
      '2026-08-21',
    )
    const first = timeline[0]
    if (first?.kind !== 'span') throw new Error('expected a span')
    expect(first.span.id).toBe('a')
  })

  it('renders no negative gap from a hand-entered overlapping row', () => {
    // Unreachable through the app — `assertNoOverlap` refuses the write — but reachable from psql,
    // and a negative gap would be worse than none.
    const timeline = buildAssignmentTimeline(
      [
        span({ id: 'a', assignedOn: '2026-04-06', releasedOn: '2026-05-31' }),
        span({ id: 'b', crewName: 'Crew B', assignedOn: '2026-04-15', releasedOn: '2026-05-15' }),
      ],
      '2026-08-21',
    )
    for (const entry of timeline) {
      if (entry.kind === 'gap') expect(entry.gap.days).toBeGreaterThan(0)
    }
  })

  it('is empty for a machine that has never been assigned', () => {
    expect(buildAssignmentTimeline([], '2026-08-21')).toEqual([])
  })
})

describe('openSpanOf derives the current assignment from the dates', () => {
  it('finds the row whose releasedOn is null', () => {
    const open = span({ id: 'b', crewName: 'Crew B', assignedOn: '2026-06-01' })
    expect(
      openSpanOf([span({ id: 'a', releasedOn: '2026-05-31' }), open])?.id,
    ).toBe('b')
  })

  it('returns null when every span is closed — an ordinary state, not an error', () => {
    expect(openSpanOf([span({ id: 'a', releasedOn: '2026-04-10' })])).toBeNull()
  })
})

describe('formatSpanLength speaks in the unit the decision is made in', () => {
  it('uses days below a fortnight', () => {
    expect(formatSpanLength(1)).toBe('1 day')
    expect(formatSpanLength(3)).toBe('3 days')
    expect(formatSpanLength(13)).toBe('13 days')
  })

  it('uses weeks past a fortnight, because "19 weeks" is the trade unit', () => {
    expect(formatSpanLength(14)).toBe('2 weeks')
    expect(formatSpanLength(133)).toBe('19 weeks')
  })
})
