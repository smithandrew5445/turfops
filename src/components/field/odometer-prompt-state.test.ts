import { describe, expect, it } from 'vitest'

import {
  canSubmitOdometer,
  dailyMilesFrom,
  odometerFormDefaults,
  shouldShowOdometerPrompt,
  startDisagreesWithPrevious,
  type PromptMachine,
} from './odometer-prompt-state'

// Every test here is a thing a foreman sees at 6pm in a truck. They live in a pure module rather
// than a component test because reaching these states in an e2e run would mean completing a real
// route against the demo database — which the suite must not mutate (see e2e/offline-queue.spec.ts).

function machine(overrides: Partial<PromptMachine> = {}): PromptMachine {
  return {
    equipmentId: 'eq-f250',
    label: 'Truck 1',
    today: null,
    previous: null,
    ...overrides,
  }
}

describe('shouldShowOdometerPrompt', () => {
  const base = { isReady: true, closedStopCount: 1, machines: [machine()], isDismissed: false }

  it('appears once ANY stop is closed, not only after the last one', () => {
    // Gating on "route empty" means it never appears on a day dispatch extends a route at 3pm.
    expect(shouldShowOdometerPrompt({ ...base, closedStopCount: 1 })).toBe(true)
    expect(shouldShowOdometerPrompt({ ...base, closedStopCount: 6 })).toBe(true)
  })

  it('stays hidden before any work is done — no 7am prompt', () => {
    // Showing it from stop 1 trains banner blindness, which is the failure the ticket names: the
    // foreman ignores it at 9:30am and never registers it again.
    expect(shouldShowOdometerPrompt({ ...base, closedStopCount: 0 })).toBe(false)
  })

  it('stays hidden until the device queue has been read', () => {
    // Deciding on an unread queue is a guess, and this prompt appearing and then vanishing is worse
    // than appearing a second late.
    expect(shouldShowOdometerPrompt({ ...base, isReady: false })).toBe(false)
  })

  it('renders nothing for a crew with no machine assigned', () => {
    // The ordinary case for a crew on foot, or one in a shared truck with no open assignment row —
    // Truck 2 in the seed is exactly this. An empty form with no truck on it would invite a reading
    // that lands nowhere.
    expect(shouldShowOdometerPrompt({ ...base, machines: [] })).toBe(false)
  })

  it('stays down once dismissed', () => {
    expect(shouldShowOdometerPrompt({ ...base, isDismissed: true })).toBe(false)
  })
})

describe('odometerFormDefaults', () => {
  it('prefills start from the previous reading, which is the reason a start column exists', () => {
    const defaults = odometerFormDefaults(
      machine({ previous: { logDate: '2026-08-26', endMiles: 112_340 } }),
    )

    expect(defaults.startMiles).toBe('112340')
    expect(defaults.isCorrection).toBe(false)
    expect(defaults.prefilledFrom).toBe('2026-08-26')
  })

  it('never prefills the end — that is the number being read off the dash', () => {
    const defaults = odometerFormDefaults(
      machine({ previous: { logDate: '2026-08-26', endMiles: 112_340 } }),
    )
    // A guess in this box would be stored as a measurement.
    expect(defaults.endMiles).toBe('')
  })

  it('opens blank on day one for a truck, which is ordinary rather than an error', () => {
    // The table starts empty by design: the ticket refuses a fabricated backfill so the gap report
    // is honest on day 2.
    const defaults = odometerFormDefaults(machine())
    expect(defaults.startMiles).toBe('')
    expect(defaults.endMiles).toBe('')
    expect(defaults.prefilledFrom).toBeNull()
  })

  it("shows TODAY'S stored row when one exists, rather than the prefill", () => {
    // THE CORRECTION CASE, and the reason today's row takes precedence: the write is an upsert, so a
    // form showing yesterday's prefill would let the crew "fix" a number they cannot see and
    // overwrite a good value.
    const defaults = odometerFormDefaults(
      machine({
        today: { startMiles: 112_340, endMiles: 112_398 },
        previous: { logDate: '2026-08-26', endMiles: 112_100 },
      }),
    )

    expect(defaults.startMiles).toBe('112340')
    expect(defaults.endMiles).toBe('112398')
    expect(defaults.isCorrection).toBe(true)
  })

  it('handles a partial row from earlier today — start entered, end still open', () => {
    const defaults = odometerFormDefaults(
      machine({ today: { startMiles: 112_340, endMiles: null } }),
    )
    expect(defaults.startMiles).toBe('112340')
    expect(defaults.endMiles).toBe('')
    expect(defaults.isCorrection).toBe(true)
  })

  it('treats a zero reading as a real value, not as absent', () => {
    // A brand-new truck delivered on a rollback reads 0, and `String(0)` must not be confused with ''.
    const defaults = odometerFormDefaults(
      machine({ previous: { logDate: '2026-08-26', endMiles: 0 } }),
    )
    expect(defaults.startMiles).toBe('0')
  })
})

describe('canSubmitOdometer', () => {
  it('refuses only the both-blank case', () => {
    // Mirrors `equipment_daily_logs_at_least_one_reading`: a row with a date, a truck and no number
    // looks like a kept record and would fool the gap report.
    expect(canSubmitOdometer({ startMiles: '', endMiles: '' })).toBe(false)
    expect(canSubmitOdometer({ startMiles: '   ', endMiles: '  ' })).toBe(false)
  })

  it('accepts all three partial shapes the ticket calls valid', () => {
    expect(canSubmitOdometer({ startMiles: '112340', endMiles: '112398' })).toBe(true)
    expect(canSubmitOdometer({ startMiles: '', endMiles: '112398' })).toBe(true)
    expect(canSubmitOdometer({ startMiles: '112340', endMiles: '' })).toBe(true)
  })

  it('does NOT disable submit for a start above the end', () => {
    // Deliberately permitted here. The Zod schema returns a readable field error; a disabled button
    // with no explanation is the worst outcome on a gloved-hands screen.
    expect(canSubmitOdometer({ startMiles: '112400', endMiles: '112340' })).toBe(true)
  })
})

describe('dailyMilesFrom', () => {
  it('shows the day as the crew types, which is the cheapest transposition check there is', () => {
    // "58 miles" looks right and "58,000 miles" does not — caught by the person who can still fix it.
    expect(dailyMilesFrom({ startMiles: '112340', endMiles: '112398' })).toBe(58)
  })

  it('shows zero for a truck that did not move, which is a real record', () => {
    expect(dailyMilesFrom({ startMiles: '112340', endMiles: '112340' })).toBe(0)
  })

  it('shows nothing until both numbers are present', () => {
    expect(dailyMilesFrom({ startMiles: '112340', endMiles: '' })).toBeNull()
    expect(dailyMilesFrom({ startMiles: '', endMiles: '112398' })).toBeNull()
  })

  it('shows nothing rather than a negative day', () => {
    // A negative day is refused by `equipment_daily_logs_end_not_before_start`; rendering "-42 miles"
    // would report a value the database is about to reject as though it were a result.
    expect(dailyMilesFrom({ startMiles: '112400', endMiles: '112340' })).toBeNull()
  })

  it('shows nothing for text or a partial number mid-typing', () => {
    expect(dailyMilesFrom({ startMiles: 'abc', endMiles: '112398' })).toBeNull()
    expect(dailyMilesFrom({ startMiles: '112340', endMiles: '112398.5' })).toBeNull()
  })
})

describe('startDisagreesWithPrevious', () => {
  it('flags a start BELOW the last reading — an odometer does not run backwards', () => {
    expect(startDisagreesWithPrevious({ startMiles: '112000', previousEndMiles: 112_340 })).toBe(
      true,
    )
  })

  it('says nothing about a start ABOVE the last reading', () => {
    // Ordinary: it means unlogged miles, which is somebody else's omission and the office report's
    // job. Nagging the crew about it here would train them to ignore the flag.
    expect(startDisagreesWithPrevious({ startMiles: '112400', previousEndMiles: 112_340 })).toBe(
      false,
    )
  })

  it('says nothing when the two agree exactly, which is the normal day', () => {
    expect(startDisagreesWithPrevious({ startMiles: '112340', previousEndMiles: 112_340 })).toBe(
      false,
    )
  })

  it('says nothing on day one, when there is nothing to disagree with', () => {
    expect(startDisagreesWithPrevious({ startMiles: '112340', previousEndMiles: null })).toBe(false)
  })

  it('says nothing about an empty or non-numeric field mid-typing', () => {
    expect(startDisagreesWithPrevious({ startMiles: '', previousEndMiles: 112_340 })).toBe(false)
    expect(startDisagreesWithPrevious({ startMiles: 'abc', previousEndMiles: 112_340 })).toBe(false)
  })
})
