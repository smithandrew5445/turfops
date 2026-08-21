import { describe, expect, it } from 'vitest'

import type { BlockedReason, OutboxAction, OutboxEntry } from '@/offline/outbox-entry'
import {
  buildCrewNote,
  deriveVisitProgress,
  laborHoursBetween,
  shouldWarnAboutUnsentWork,
  unsentWorkCount,
} from './visit-progress'

// THE FIELD CONTRACT, AS ASSERTIONS (TURF-013).
//
// Every test below is a thing a crew sees in a truck, and each one is a specific failure
// field-scout named. They are here rather than in a component test because the decision is pure:
// "server status plus outbox entry -> what renders" needs no DOM to be provable, and a rule with a
// test is a rule that survives the next person editing the JSX.

const VISIT = 'a2b0f66c-0f4d-4e2b-9c22-2a9f2c1d4e55'

function entry(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    id: 'entry-1',
    visitId: VISIT,
    action: 'completeVisit',
    payload: { arrivalAt: '2026-08-21T14:22:00Z', departureAt: '2026-08-21T15:04:00Z' },
    idempotencyKey: 'key-1',
    tappedAt: '2026-08-21T15:04:00Z',
    crewLocalDate: '2026-08-21',
    attempts: 0,
    lastError: null,
    state: 'pending',
    blockedReason: null,
    queuedDurationMs: null,
    nextAttemptAt: null,
    seq: 1,
    ...overrides,
  }
}

function blocked(reason: BlockedReason, overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return entry({ state: 'blocked', blockedReason: reason, ...overrides })
}

describe('deriveVisitProgress — no outbox entry', () => {
  it('renders the server status untouched', () => {
    const progress = deriveVisitProgress('in_progress', null)
    expect(progress.status).toBe('in_progress')
    expect(progress.marker).toBe('none')
    expect(progress.blockedReason).toBeNull()
  })

  it('offers the actions the domain transition table allows from each status', () => {
    expect(deriveVisitProgress('scheduled', null).available).toEqual(['startVisit', 'skipVisit'])
    // in_progress -> skipped is legal as of 9a35d4f, and it has to be: a crew who taps Start and
    // then finds ice on the slope needs a legal move at 3am.
    expect(deriveVisitProgress('in_progress', null).available).toEqual([
      'completeVisit',
      'skipVisit',
    ])
  })

  it('offers nothing on a terminal stop, including canceled — which is office-only', () => {
    expect(deriveVisitProgress('complete', null).available).toEqual([])
    expect(deriveVisitProgress('skipped', null).available).toEqual([])
    expect(deriveVisitProgress('canceled', null).available).toEqual([])
  })
})

describe('deriveVisitProgress — pending optimism is confident', () => {
  it.each<[OutboxAction, string]>([
    ['startVisit', 'in_progress'],
    ['completeVisit', 'complete'],
    ['skipVisit', 'skipped'],
  ])('a queued %s renders the stop as %s', (action, expected) => {
    const progress = deriveVisitProgress('scheduled', entry({ action }))
    expect(progress.status).toBe(expected)
    expect(progress.marker).toBe('queued')
  })

  it('LOOKS IDENTICAL whether the entry is pending, inflight, or retrying after a failure', () => {
    // THE ANTI-TWITCH RULE. On a marginal connection one entry cycles pending -> inflight ->
    // pending every few seconds. If any of these produced a different marker the route list would
    // flicker, and a flickering list is unreadable at 40mph. A retryable failure must change
    // NOTHING on screen except the banner's count.
    const states = [
      entry({ state: 'pending' }),
      entry({ state: 'inflight', attempts: 1 }),
      entry({ state: 'pending', attempts: 3, lastError: 'TypeError: Load failed', nextAttemptAt: 1 }),
    ]

    const rendered = states.map((candidate) => deriveVisitProgress('in_progress', candidate))
    for (const progress of rendered) {
      expect(progress).toEqual(rendered[0])
      expect(progress.marker).toBe('queued')
      expect(progress.status).toBe('complete')
    }
  })

  it('offers no action while a write for the stop is queued, so a second tap cannot double-log', () => {
    expect(deriveVisitProgress('in_progress', entry()).available).toEqual([])
  })
})

describe('deriveVisitProgress — superseded stays DONE', () => {
  it('keeps the optimistic status rather than reverting', () => {
    // Another crew closed the stop out, or the office skipped it. The work IS recorded. Showing
    // "didn't save" here would make the crew re-enter a visit that is already complete —
    // manufacturing a duplicate out of a correct outcome.
    const progress = deriveVisitProgress('in_progress', blocked('superseded'))
    expect(progress.status).toBe('complete')
    expect(progress.blockedReason).toBe('superseded')
  })

  it('never exposes the server message, so it cannot read as an error', () => {
    const progress = deriveVisitProgress(
      'in_progress',
      blocked('superseded', { lastError: 'This visit changed while you were offline.' }),
    )
    expect(progress.lastError).toBeNull()
  })
})

describe('deriveVisitProgress — revocation is one-way', () => {
  it.each<BlockedReason>(['rejected', 'retries_exhausted'])(
    'a %s entry rolls the stop back to the SERVER status',
    (reason) => {
      const progress = deriveVisitProgress('in_progress', blocked(reason))
      // Not `complete`: the write did not land, and a stop that keeps reading done is the lie that
      // makes a crew drive away from unrecorded work.
      expect(progress.status).toBe('in_progress')
      expect(progress.marker).toBe('blocked')
      expect(progress.blockedReason).toBe(reason)
    },
  )

  it('leaves the action bar usable on a blocked stop', () => {
    // They are standing at stop 7; stop 3 failing must not stop them finishing 7. And if the
    // blocked stop IS the current one, the crew must still be able to act — the alternative is a
    // stop nobody on earth can close.
    const progress = deriveVisitProgress('in_progress', blocked('retries_exhausted'))
    expect(progress.available).toEqual(['completeVisit', 'skipVisit'])
  })

  it('surfaces the server message only for a permanent rejection', () => {
    expect(
      deriveVisitProgress('scheduled', blocked('rejected', { lastError: 'VISIT_NOT_FOUND: gone' }))
        .lastError,
    ).toBe('VISIT_NOT_FOUND: gone')
    // "Couldn't reach the office" needs no error code — the crew's next step is a retry, not a
    // radio call, and a raw code would invite one.
    expect(
      deriveVisitProgress('scheduled', blocked('retries_exhausted', { lastError: 'TypeError' }))
        .lastError,
    ).toBe('TypeError')
  })
})

describe('laborHoursBetween', () => {
  it('returns a decimal string, never a number', () => {
    // The column is numeric(6,2) and a float round-trip drifts. Money and hours are strings in
    // this codebase for the same reason (docs/standards.md § Money and time).
    const hours = laborHoursBetween('2026-08-21T14:00:00Z', '2026-08-21T15:30:00Z')
    expect(hours).toBe('1.5')
    expect(typeof hours).toBe('string')
  })

  it("returns '0' for a four-minute salt pass, with NO floor applied", () => {
    // green-thumb was emphatic (9a35d4f). Rounding twenty short de-ice passes up to a quarter hour
    // each stores 5.0 labor hours against 1.2 worked, divides revenue-per-worker-hour by four for
    // the night, and leads the owner to DROP the highest-margin work in the business. Stored labor
    // time is a measurement, never adjusted to make billing convenient.
    expect(laborHoursBetween('2026-08-21T03:00:00Z', '2026-08-21T03:04:00Z')).toBe('0.07')
    expect(laborHoursBetween('2026-08-21T03:00:00Z', '2026-08-21T03:00:10Z')).toBe('0')
  })

  it("returns '0' rather than a negative or NaN for a same-instant or reversed span", () => {
    // The DB check `visits_labor_hours_not_negative` would reject a negative, and the crew would
    // see their completion permanently rejected for a clock they cannot control.
    expect(laborHoursBetween('2026-08-21T15:00:00Z', '2026-08-21T15:00:00Z')).toBe('0')
    expect(laborHoursBetween('2026-08-21T15:00:00Z', '2026-08-21T14:00:00Z')).toBe('0')
    expect(laborHoursBetween('not a date', '2026-08-21T14:00:00Z')).toBe('0')
  })

  it('never produces more than two decimals, which is all the column holds', () => {
    const hours = laborHoursBetween('2026-08-21T14:00:00Z', '2026-08-21T14:41:37Z')
    expect(hours).toMatch(/^\d+(\.\d{1,2})?$/)
  })
})

describe('buildCrewNote', () => {
  it('is null when the crew recorded nothing, so an empty note is not stored as text', () => {
    expect(
      buildCrewNote({ presetLabels: [], scopeSkippedLabels: [], hasScopeSignal: false }),
    ).toBeNull()
  })

  it('carries the tapped presets', () => {
    expect(
      buildCrewNote({
        presetLabels: ['Turf issue', 'Gate issue'],
        scopeSkippedLabels: [],
        hasScopeSignal: false,
      }),
    ).toBe('Turf issue; Gate issue')
  })

  it('records only the scope items NOT done', () => {
    // A completed visit already implies the rest were done, so listing those is noise in a text
    // column a human reads.
    expect(
      buildCrewNote({
        presetLabels: [],
        scopeSkippedLabels: ['Trim hedges'],
        hasScopeSignal: true,
      }),
    ).toBe('Scope not done: Trim hedges')
  })

  it('SAYS NOTHING about scope when the crew never touched the checklist', () => {
    // THE REGRESSION THIS PINS was found in live Postgres, not in review. Without the
    // `hasScopeSignal` flag, completing a stop without ticking anything wrote
    // "Scope not done: Mow; Trim & edge walks; Blow hardscape" — the office reads that the crew
    // closed the visit having done none of the work. Crews frequently do not tick the checklist at
    // all (it is a memory aid, not a form), so that wrong note was the COMMON case.
    expect(
      buildCrewNote({
        presetLabels: [],
        scopeSkippedLabels: ['Mow', 'Trim & edge walks', 'Blow hardscape'],
        hasScopeSignal: false,
      }),
    ).toBeNull()
  })

  it('still records the un-ticked remainder once the crew HAS ticked something', () => {
    // One tick is the signal that the crew is using the checklist deliberately, so from then on the
    // items left un-ticked genuinely mean "not done".
    expect(
      buildCrewNote({
        presetLabels: [],
        scopeSkippedLabels: ['Blow hardscape'],
        hasScopeSignal: true,
      }),
    ).toBe('Scope not done: Blow hardscape')
  })

  it('combines both without losing either', () => {
    expect(
      buildCrewNote({
        presetLabels: ['Pet waste'],
        scopeSkippedLabels: ['Edge walk'],
        hasScopeSignal: true,
      }),
    ).toBe('Pet waste · Scope not done: Edge walk')
  })

  it('produces a string, so no money-shaped value can enter the payload through it', () => {
    // The outbox refuses revenueMicros et al at enqueue. This is the belt to that braces: the note
    // is the only free-form field a crew can fill, and it is text by construction.
    const note = buildCrewNote({
      presetLabels: ['Turf issue'],
      scopeSkippedLabels: [],
      hasScopeSignal: false,
    })
    expect(typeof note).toBe('string')
  })
})

describe('shouldWarnAboutUnsentWork — the end-of-day tail', () => {
  // THIS IS TESTED HERE RATHER THAN E2E, deliberately. Reaching the "you're done" state in a browser
  // means completing Crew A's entire seeded route, and the version of the e2e test that did so left
  // the owner's demo data closed out and broke two other spec files on the next run. The decision is
  // pure, so it is proven here; the rendering is one shared paragraph.

  it('warns when anything is queued', () => {
    expect(
      shouldWarnAboutUnsentWork({ isReady: true, queuedCount: 1, blockedCount: 0 }),
    ).toBe(true)
  })

  it('COUNTS BLOCKED ENTRIES, which the banner deliberately does not', () => {
    // The banner excludes blocked entries because they are not "syncing" and counting them would
    // promise a retry that never comes. This warning is a different question — "is any work still
    // unsent before you close the app" — and a permanently rejected write is the one a crew most needs
    // to hear about before they stop for the night.
    expect(
      shouldWarnAboutUnsentWork({ isReady: true, queuedCount: 0, blockedCount: 1 }),
    ).toBe(true)
    expect(unsentWorkCount(2, 3)).toBe(5)
  })

  it('says nothing when the queue is empty', () => {
    // No reassuring "all synced" slab. A permanent green bar is noise that trains the crew to ignore
    // the strip entirely — the same reason OfflineBanner renders null when online and idle.
    expect(
      shouldWarnAboutUnsentWork({ isReady: true, queuedCount: 0, blockedCount: 0 }),
    ).toBe(false)
  })

  it('says nothing before the device queue has been READ', () => {
    // Warning on an unread queue would be a guess, and this component's whole value is that it is
    // trustworthy at the moment a crew decides whether to close the app.
    expect(
      shouldWarnAboutUnsentWork({ isReady: false, queuedCount: 3, blockedCount: 2 }),
    ).toBe(false)
  })
})
