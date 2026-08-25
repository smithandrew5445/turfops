import { describe, expect, it } from 'vitest'

import { TODAY, visitRows } from './data'

// INVARIANTS THE SEED MUST HOLD ON EVERY DAY IT IS RUN, not just the day it was written.
//
// WHY THIS FILE EXISTS. `TODAY = businessLocalDate()`, so most of the seed's dates are derived from the
// run date — deliberately, because a demo whose current stop is always "today" is the whole reason the
// owner can open it any morning and see live work. The failure mode that creates is subtle: a date that
// is HARDCODED while the dates around it drift stays correct for a few days and then quietly becomes
// nonsense.
//
// That is not hypothetical. `hollenMakeupId` was `date: '2026-06-22'` while the rain-out it makes up for
// drifts with the cadence. Computed forward: a seed run on 2026-08-31 put the skip and its own makeup on
// the SAME day, and from 2026-09-01 the makeup PRECEDED the skip — "skipped Jun 23, rescheduled to
// Jun 22" on the deployment a hiring manager sees. Six days of runway from when it was written, and
// nothing caught it: the e2e asserts only that *a* reschedule link exists.
//
// So these tests assert RELATIONSHIPS between seeded dates rather than the dates themselves. A test
// asserting `date === '2026-06-22'` would have passed throughout and proven nothing.

describe('the seeded reschedule chain', () => {
  it('always points forward in time', () => {
    // THE INVARIANT THE BUG BROKE. A visit rescheduled to an EARLIER date is not a rain delay, it is a
    // corrupted record — and it is rendered on the property activity thread as a chain a reader follows.
    const rescheduled = visitRows.filter(
      (visit): visit is typeof visit & { rescheduledToVisitId: string } =>
        typeof (visit as { rescheduledToVisitId?: unknown }).rescheduledToVisitId === 'string',
    )

    // Guard against the test silently passing on an empty set — the seed is supposed to demonstrate this
    // feature, so zero chains means the fixture stopped covering it.
    expect(rescheduled.length).toBeGreaterThan(0)

    for (const original of rescheduled) {
      const replacement = visitRows.find((visit) => visit.id === original.rescheduledToVisitId)
      expect(replacement, `no replacement row for ${original.scheduledDate}`).toBeDefined()
      if (replacement === undefined) continue
      expect(
        replacement.scheduledDate > original.scheduledDate,
        `replacement ${replacement.scheduledDate} must be AFTER the skipped ${original.scheduledDate}`,
      ).toBe(true)
    }
  })

  it('does not put a skip and its replacement on the same day', () => {
    // The 2026-08-31 case specifically. Not caught by "forward in time" if that used >=, which is why
    // the assertion above is a strict inequality and this states the reason separately.
    for (const original of visitRows) {
      const id = (original as { rescheduledToVisitId?: unknown }).rescheduledToVisitId
      if (typeof id !== 'string') continue
      const replacement = visitRows.find((visit) => visit.id === id)
      if (replacement === undefined) continue
      expect(replacement.scheduledDate).not.toBe(original.scheduledDate)
    }
  })
})

describe('the seeded day is shaped for the demo', () => {
  // These are the facts the crew and office screens are built to show. They are asserted as SHAPE
  // (at least one of each) rather than as counts, because the number of stops legitimately changes with
  // the weekday — which is the other half of TURF-046.

  it('has exactly one visit in progress, so "who is on site" has something to show', () => {
    const inProgress = visitRows.filter(
      (visit) => visit.scheduledDate === TODAY && visit.status === 'in_progress',
    )
    // ONE, not "at least one": the office board renders a single live row and the crew screen needs
    // exactly one open visit to close out. Two would make both screens ambiguous.
    expect(inProgress).toHaveLength(1)
  })

  it('has both completed and scheduled work today, so the day looks mid-route', () => {
    const today = visitRows.filter((visit) => visit.scheduledDate === TODAY)
    expect(today.filter((visit) => visit.status === 'complete').length).toBeGreaterThan(0)
    expect(today.filter((visit) => visit.status === 'scheduled').length).toBeGreaterThan(0)
  })

  it('never schedules a visit before its own creation story makes sense', () => {
    // A cheap sanity check on the cadence helpers: no seeded visit lands on a date that is not a real
    // ISO date, which is how an off-by-one in `addDays` or `weeklyFrom` would first surface.
    for (const visit of visitRows) {
      expect(visit.scheduledDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(Number.isNaN(Date.parse(visit.scheduledDate))).toBe(false)
    }
  })
})
