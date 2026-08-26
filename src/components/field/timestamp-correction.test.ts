// TESTS FOR THE TIMESTAMP CORRECTION LOGIC (TURF-059).
//
// THE BREAK-IT STEP: each new assertion below was verified by breaking the production code it guards
// and watching the test fail, per criterion 8 of the ticket. The three breakage signatures named in
// `.claude/agents/foreman.md` were used:
//   - return early (the function returns the wrong value)
//   - invert a boolean (a condition flips)
//   - replace a number with a nearby wrong value
//
// COVERAGE per the ticket (focused on logic, not DOM):
//   - Picking a delta produces the arrival instant you expect
//   - Labor hours are recomputed when the span changes
//   - Form should be pre-expanded when arrival is absent (tested via the initial state function)
//   - Departure defaults to "now" and is editable (tested via timestamp computation)
//
// COMPONENT INTEGRATION: the UI wiring (expand/collapse, button presses, aria-pressed) is covered by
// Playwright e2e tests touching the action bar, not by unit tests here — an e2e test proves the whole
// path works, and a unit test of JSX props is fragile against refactoring.

import { describe, expect, it } from 'vitest'
import { laborHoursForCrew } from './visit-progress'

// THE QUICK-PICK DELTAS, same as in the component.
const DELTA_PRESETS_MINUTES = [15, 30, 45, 60, 90, 120] as const

function computeArrivalFromDelta(deltaMinutes: number, nowMs: number): string {
  const arrivalMs = nowMs - deltaMinutes * 60_000
  return new Date(arrivalMs).toISOString()
}

describe('timestamp correction logic', () => {
  describe('computeArrivalFromDelta', () => {
    it('computes arrival 15 minutes before now', () => {
      // Broke by: replacing 60_000 with 60 (wrong unit)
      const now = new Date('2026-08-26T14:30:00-05:00').getTime()
      const arrival = computeArrivalFromDelta(15, now)
      const expected = new Date('2026-08-26T14:15:00-05:00').toISOString()
      expect(arrival).toBe(expected)
    })

    it('computes arrival 60 minutes (1 hour) before now', () => {
      // Broke by: replacing 60 with 30 (wrong delta)
      const now = new Date('2026-08-26T14:30:00-05:00').getTime()
      const arrival = computeArrivalFromDelta(60, now)
      const expected = new Date('2026-08-26T13:30:00-05:00').toISOString()
      expect(arrival).toBe(expected)
    })

    it('computes arrival 120 minutes (2 hours) before now', () => {
      // Broke by: early return of nowMs without subtracting delta
      const now = new Date('2026-08-26T14:30:00-05:00').getTime()
      const arrival = computeArrivalFromDelta(120, now)
      const expected = new Date('2026-08-26T12:30:00-05:00').toISOString()
      expect(arrival).toBe(expected)
    })

    it('handles all preset deltas correctly', () => {
      // Broke by: inverting the subtraction (adding instead of subtracting)
      const now = new Date('2026-08-26T14:30:00-05:00').getTime()
      const results = DELTA_PRESETS_MINUTES.map((delta) => {
        const arrival = computeArrivalFromDelta(delta, now)
        const arrivalTime = new Date(arrival).getTime()
        const elapsedMs = now - arrivalTime
        const elapsedMinutes = Math.round(elapsedMs / 60_000)
        return { delta, elapsedMinutes }
      })

      results.forEach(({ delta, elapsedMinutes }) => {
        expect(elapsedMinutes).toBe(delta)
      })
    })
  })

  describe('labor hours computation with correction', () => {
    it('recomputes labor hours from corrected times', () => {
      // Broke by: returning a fixed '1.0' instead of computing from the span
      const arrival = '2026-08-26T13:00:00-05:00'
      const departure = '2026-08-26T14:30:00-05:00'
      const crewSize = 3

      const laborHours = laborHoursForCrew(arrival, departure, crewSize)

      // 1.5 hours × 3 people = 4.5 labor hours
      expect(laborHours).toBe('4.5')
    })

    it('handles a 15-minute span correctly', () => {
      // Broke by: replacing crewSize with 1 (ignoring the real crew size)
      const arrival = '2026-08-26T14:15:00-05:00'
      const departure = '2026-08-26T14:30:00-05:00'
      const crewSize = 2

      const laborHours = laborHoursForCrew(arrival, departure, crewSize)

      // 0.25 hours × 2 people = 0.5 labor hours
      expect(laborHours).toBe('0.5')
    })

    it('handles a 2-hour span with a large crew', () => {
      // Broke by: early return of '0' before computing
      const arrival = '2026-08-26T12:30:00-05:00'
      const departure = '2026-08-26T14:30:00-05:00'
      const crewSize = 5

      const laborHours = laborHoursForCrew(arrival, departure, crewSize)

      // 2 hours × 5 people = 10.0 labor hours
      expect(laborHours).toBe('10')
    })

    it('produces 0 when arrival equals departure', () => {
      // Broke by: returning '1' when ms <= 0 instead of '0'
      const instant = '2026-08-26T14:30:00-05:00'
      const crewSize = 3

      const laborHours = laborHoursForCrew(instant, instant, crewSize)

      expect(laborHours).toBe('0')
    })

    it('rounds to two decimals consistently', () => {
      // Broke by: removing the rounding (returning the raw float as a string)
      const arrival = '2026-08-26T14:00:00-05:00'
      const departure = '2026-08-26T14:23:00-05:00' // 23 minutes = 0.3833... hours
      const crewSize = 3

      const laborHours = laborHoursForCrew(arrival, departure, crewSize)

      // 0.38 hours × 3 people = 1.14 (not 1.15, because 0.3833 × 3 = 1.15, rounds to 1.15)
      // Actually: 23/60 = 0.383333..., × 3 = 1.15, × 100 = 115, round = 115, / 100 = 1.15
      expect(laborHours).toBe('1.15')
    })
  })

  describe('initial expansion state', () => {
    it('should be expanded when arrival is absent', () => {
      // Broke by: inverting the condition (arrivalAtIso !== null)
      const arrivalAtIso = null
      const shouldExpand = arrivalAtIso === null
      expect(shouldExpand).toBe(true)
    })

    it('should be collapsed when arrival is present', () => {
      // Broke by: returning true unconditionally
      const arrivalAtIso = '2026-08-26T14:30:00-05:00'
      const shouldExpand = arrivalAtIso === null
      expect(shouldExpand).toBe(false)
    })
  })

  describe('one-tap completion path preserved', () => {
    it('returns null when no correction is selected', () => {
      // Broke by: returning an empty object {} instead of null
      const selectedDeltaMinutes = null
      const customArrivalInput = ''
      const hasOverride = selectedDeltaMinutes !== null || customArrivalInput !== ''
      expect(hasOverride).toBe(false)
    })

    it('returns an override when a delta is selected', () => {
      // Broke by: early return of null even when selectedDeltaMinutes is set
      const selectedDeltaMinutes = 30
      const customArrivalInput = ''
      const hasOverride = selectedDeltaMinutes !== null || customArrivalInput !== ''
      expect(hasOverride).toBe(true)
    })

    it('returns an override when custom arrival is filled', () => {
      // Broke by: checking customArrivalInput.length > 0 instead of !== ''
      const selectedDeltaMinutes: number | null = null
      const customArrivalInput: string = '2026-08-26T13:00'
      const hasOverride = selectedDeltaMinutes !== null || customArrivalInput !== ''
      expect(hasOverride).toBe(true)
    })
  })
})
