import { describe, expect, it } from 'vitest'

import { assembleDayBoard } from './day-board'
import type { BoardStop, UnbilledQueue } from '@/components/office/day-board-view-model'

// The board's DERIVATIONS, tested without a connection — which is the reason `assembleDayBoard` is
// a pure exported function rather than an inline block inside `getDayBoard`. Everything a board can
// get subtly wrong while still rendering plausibly lives here: the per-crew renumbering, the
// unassigned bucket, the hold worklist, and the money totals.
//
// The fixtures mirror the SEEDED shape verified against the live database (11 visits on 2026-08-21:
// Crew A with completed stops, one in progress and stops ahead; Crew B on a commercial run; and
// 86 Wrenfield Ct on Harlan Boyce's suspended account, still `scheduled`).

const EMPTY_UNBILLED: UnbilledQueue = {
  visitCount: 0,
  oldestLabel: null,
  missingRevenueCount: 0,
  totalMicros: 0n,
}

function stop(overrides: Partial<BoardStop> & { visitId: string }): BoardStop {
  return {
    sequence: 1,
    assignedCrewLabel: 'Crew A',
    propertyId: `prop-${overrides.visitId}`,
    addressLine1: '1418 Kestrel Ridge Ln',
    city: 'Larkhaven',
    customerId: `cust-${overrides.visitId}`,
    customerName: 'Marge Hollen',
    serviceLabel: 'Mowing',
    divisionName: 'Lawncare',
    status: 'scheduled',
    arrivalLabel: null,
    departureLabel: null,
    arrivalAtMs: null,
    departureAtMs: null,
    isOnHold: false,
    assistingCrews: [],
    ...overrides,
  }
}

describe('assembleDayBoard — grouping', () => {
  it('groups stops by the crew booked on them, in crew-name order', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'b1', assignedCrewLabel: 'Crew B' }),
        stop({ visitId: 'a1', assignedCrewLabel: 'Crew A' }),
        stop({ visitId: 'a2', assignedCrewLabel: 'Crew A' }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.crews.map((crew) => crew.name)).toEqual(['Crew A', 'Crew B'])
    expect(board.crews[0]?.stops).toHaveLength(2)
    expect(board.totalStops).toBe(3)
  })

  it('renumbers stops WITHIN each crew rather than across the whole day', () => {
    // The failure this pins: `getRouteForDate` sequences across every crew, so Crew B's first stop
    // arrives as sequence 3. Rendering that would have the board say "stop 3" while the crew's own
    // screen says "stop 1", and a dispatch call ("you're on stop 3") would mean two different
    // addresses at the two ends of the phone.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'a1', assignedCrewLabel: 'Crew A', sequence: 1 }),
        stop({ visitId: 'a2', assignedCrewLabel: 'Crew A', sequence: 2 }),
        stop({ visitId: 'b1', assignedCrewLabel: 'Crew B', sequence: 3 }),
        stop({ visitId: 'b2', assignedCrewLabel: 'Crew B', sequence: 4 }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    const crewB = board.crews.find((crew) => crew.name === 'Crew B')
    expect(crewB?.stops.map((s) => s.sequence)).toEqual([1, 2])
  })

  it('preserves route order within a crew', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'first', addressLine1: '1530 Thistledown Ct' }),
        stop({ visitId: 'second', addressLine1: '2207 Birch Hollow Way' }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews[0]?.stops.map((s) => s.addressLine1)).toEqual([
      '1530 Thistledown Ct',
      '2207 Birch Hollow Way',
    ])
  })

  it('buckets a stop with no crew separately instead of dropping it', () => {
    // A stop nobody is booked on is exactly what an owner needs to see at 6am, and it is invisible
    // on a board that only groups by crew. Dropping it would be the worst outcome: the board would
    // look complete while a property goes unserviced.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'a1' }),
        stop({ visitId: 'orphan', assignedCrewLabel: null }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.unassigned.map((s) => s.visitId)).toEqual(['orphan'])
    expect(board.crews).toHaveLength(1)
    // Still counted in the day's total — the stop exists whether or not anyone is assigned.
    expect(board.totalStops).toBe(2)
  })

  it('treats a blank or whitespace crew label as no crew at all', () => {
    // `assigned_crew` is free text. '' and '   ' are the same fact as null, and a crew column
    // headed by an empty string would render as an anonymous panel nobody can act on.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'blank', assignedCrewLabel: '' }),
        stop({ visitId: 'spaces', assignedCrewLabel: '   ' }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews).toHaveLength(0)
    expect(board.unassigned).toHaveLength(2)
  })

  it('trims a crew label so one crew is not two columns', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'a1', assignedCrewLabel: 'Crew A' }),
        stop({ visitId: 'a2', assignedCrewLabel: ' Crew A ' }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews).toHaveLength(1)
    expect(board.crews[0]?.stops).toHaveLength(2)
  })
})

describe('assembleDayBoard — progress', () => {
  it('counts complete, and counts in_progress and scheduled as remaining', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'done', status: 'complete' }),
        stop({ visitId: 'live', status: 'in_progress' }),
        stop({ visitId: 'ahead', status: 'scheduled' }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    const crew = board.crews[0]
    expect(crew?.completeCount).toBe(1)
    expect(crew?.remainingCount).toBe(2)
    expect(board.completeCount).toBe(1)
  })

  it('does NOT count a skipped stop as remaining', () => {
    // A rained-out stop is a decision already made. Counting it as outstanding leaves a board that
    // never reaches zero, which trains an owner to ignore the count.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'done', status: 'complete' }),
        stop({ visitId: 'rained', status: 'skipped' }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews[0]?.remainingCount).toBe(0)
    expect(board.crews[0]?.completeCount).toBe(1)
  })

  it('reports a crew as working only when a stop is in progress', () => {
    const working = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'live', status: 'in_progress' })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })
    expect(working.crews[0]?.isWorking).toBe(true)

    const idle = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'ahead', status: 'scheduled' })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })
    expect(idle.crews[0]?.isWorking).toBe(false)
  })

  it('attaches logged hours to the crew that earned them, as the stored string', () => {
    // The decimal is passed through exactly as `numeric(6,2)` stored it and summed in Postgres.
    // Parsing it into a float to add it up in JS is the error money lives in bigint to avoid, and
    // hours are what the eventual per-hour costing divides by.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'a1', assignedCrewLabel: 'Crew A', status: 'complete' }),
        stop({ visitId: 'b1', assignedCrewLabel: 'Crew B', status: 'complete' }),
      ],
      laborHoursByCrew: new Map([
        ['Crew A', '4.07'],
        ['Crew B', '9.45'],
      ]),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews.find((c) => c.name === 'Crew A')?.laborHours).toBe('4.07')
    expect(board.crews.find((c) => c.name === 'Crew B')?.laborHours).toBe('9.45')
  })

  it('leaves logged hours null for a crew with nothing complete', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'ahead', status: 'scheduled' })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    // Null, not '0.00'. "No hours recorded yet" and "worked zero hours" are different facts.
    expect(board.crews[0]?.laborHours).toBeNull()
  })
})

describe('assembleDayBoard — the hold worklist', () => {
  it('lists a held stop across every crew, in route order', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'ok' }),
        stop({
          visitId: 'kestrel',
          addressLine1: '86 Wrenfield Ct',
          customerName: 'Harlan Boyce',
          isOnHold: true,
        }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.heldStops.map((s) => s.addressLine1)).toEqual(['86 Wrenfield Ct'])
  })

  it('keeps a COMPLETED stop on a held account in the worklist', () => {
    // The hold landed after the work did. That is a billing decision, not a dispatch one — and
    // dropping it would make the worklist read as clear when it is not.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'worked', status: 'complete', isOnHold: true })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.heldStops).toHaveLength(1)
  })

  it('is empty when no account is on hold', () => {
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'a1' })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.heldStops).toEqual([])
  })

  it('still shows the held stop in its crew column, not only in the worklist', () => {
    // The board is where the account problem is acted on, but the stop is also part of the crew's
    // day — removing it from the column would make the crew's stop count disagree with the crew's
    // own screen.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'kestrel', isOnHold: true })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews[0]?.stops).toHaveLength(1)
    expect(board.heldStops).toHaveLength(1)
  })
})

describe('assembleDayBoard — money', () => {
  it('totals revenue over COMPLETED stops only', () => {
    // A scheduled stop has not earned anything. Including it would make the morning's figure a
    // forecast wearing a fact's formatting.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'done1', status: 'complete', revenueMicros: 52_000_000n }),
        stop({ visitId: 'done2', status: 'complete', revenueMicros: 68_000_000n }),
        stop({ visitId: 'ahead', status: 'scheduled', revenueMicros: 999_000_000n }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.completeRevenueMicros).toBe(120_000_000n)
    expect(board.crews[0]?.completeRevenueMicros).toBe(120_000_000n)
  })

  it('sums as bigint, so a large day does not drift', () => {
    // The seeded commercial run: 395.00 + 245.00. A float sum is the bug ADR-0005 exists to
    // prevent, and it would surface first on the largest number on the screen.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'ridgeline', status: 'complete', revenueMicros: 395_000_000n }),
        stop({ visitId: 'fernhollow', status: 'complete', revenueMicros: 245_000_000n }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.completeRevenueMicros).toBe(640_000_000n)
    expect(typeof board.completeRevenueMicros).toBe('bigint')
  })

  it('treats a completed stop with NO revenue as zero rather than throwing', () => {
    // Real rows: two completed uninvoiced visits in the seed have `revenue_micros = null`. A
    // seasonal-flat snow push also legitimately has none — the season bills, not the push.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({ visitId: 'priced', status: 'complete', revenueMicros: 48_000_000n }),
        stop({ visitId: 'unpriced', status: 'complete', revenueMicros: null }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.completeRevenueMicros).toBe(48_000_000n)
  })

  it('OMITS every money key when the viewer may not read financials', () => {
    // ABSENT, not zero. `completeRevenueMicros === undefined` is "we never read it";
    // `0n` is "the day earned nothing". Rendering a real zero as a redaction — or a redaction as a
    // real zero — is the confusion ADR-0013 draws the absent/null distinction to prevent.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [stop({ visitId: 'done', status: 'complete' })],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: { visitCount: 0, oldestLabel: null, missingRevenueCount: 0 },
      canReadMoney: false,
    })

    expect('completeRevenueMicros' in board).toBe(false)
    expect('completeRevenueMicros' in (board.crews[0] ?? {})).toBe(false)
  })

  it('reports zero — not absent — for a money-reading viewer on an empty day', () => {
    const board = assembleDayBoard({
      date: '2026-08-23',
      stops: [],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.completeRevenueMicros).toBe(0n)
  })
})

describe('assembleDayBoard — the empty day', () => {
  it('returns a renderable board with no stops rather than throwing', () => {
    // A Sunday, or 5am before dispatch. Reachable every week, so it must not look like a failure.
    const board = assembleDayBoard({
      date: '2026-08-23',
      stops: [],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: true,
    })

    expect(board.crews).toEqual([])
    expect(board.unassigned).toEqual([])
    expect(board.heldStops).toEqual([])
    expect(board.totalStops).toBe(0)
    expect(board.completeCount).toBe(0)
  })

  it('still carries the unbilled queue on a day with no scheduled work', () => {
    // Billing backlog does not care that nothing is booked today, and on a quiet day it is the most
    // useful thing on the screen.
    const board = assembleDayBoard({
      date: '2026-08-23',
      stops: [],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: {
        visitCount: 53,
        oldestLabel: 'Friday, Oct 24',
        missingRevenueCount: 2,
        totalMicros: 9_313_000_000n,
      },
      canReadMoney: true,
    })

    expect(board.unbilled.visitCount).toBe(53)
    expect(board.unbilled.totalMicros).toBe(9_313_000_000n)
    expect(board.unbilled.missingRevenueCount).toBe(2)
  })

  it('labels the day it describes in the business timezone', () => {
    // 2026-08-21 is a Friday. Via parseCalendarDate, which parses a `date` column at noon UTC
    // precisely so the label does not slip a day when shifted into the business zone.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.dayLabel).toBe('Friday, Aug 21')
    expect(board.date).toBe('2026-08-21')
  })
})

describe('assembleDayBoard — cross-crew help', () => {
  it('carries assisting crews through to the stop', () => {
    // Recorded per VISIT, not per property (CLAUDE.md § Job costing). The board is where an owner
    // notices it, because it is the reason a crew's stop count and its logged hours disagree.
    const board = assembleDayBoard({
      date: '2026-08-21',
      stops: [
        stop({
          visitId: 'ridgeline',
          assignedCrewLabel: 'Crew B',
          status: 'complete',
          assistingCrews: ['Crew A'],
        }),
      ],
      laborHoursByCrew: new Map(),
      assistHoursByCrew: new Map(),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    expect(board.crews[0]?.stops[0]?.assistingCrews).toEqual(['Crew A'])
    // BEING MENTIONED ON A STOP DOES NOT CREATE A COLUMN. The stop belongs to the crew booked on it,
    // and giving an assisting crew a column here would double-count the stop. Recorded HOURS are a
    // different matter — see the next test, which is the one case that does earn a column.
    expect(board.crews.map((c) => c.name)).toEqual(['Crew B'])
  })

  it('credits assist hours to the crew that worked them, separately from their own', () => {
    // THE DEFECT THIS FIXES WAS LIVE AND MEASURED (TURF-045). `getLaborHoursByCrew` groups
    // `visits.labor_hours` by the VISIT's crew, so an assisting crew's hours were credited to nobody
    // at all. On the seeded route for 2026-08-23 the board read Crew A 4.07 hours while Crew A had
    // also worked 1.25 hours on Crew B's stop — their day understated by 23%. Because the hours
    // inflated no one, the error cancelled out of every total and was invisible.
    const board = assembleDayBoard({
      date: '2026-08-23',
      stops: [
        stop({ visitId: 'a1', assignedCrewLabel: 'Crew A', status: 'complete' }),
        stop({
          visitId: 'ridgeline',
          assignedCrewLabel: 'Crew B',
          status: 'complete',
          assistingCrews: ['Crew A'],
        }),
      ],
      laborHoursByCrew: new Map([
        ['Crew A', '4.07'],
        ['Crew B', '9.45'],
      ]),
      assistHoursByCrew: new Map([['Crew A', '1.25']]),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    const crewA = board.crews.find((c) => c.name === 'Crew A')
    // SEPARATE, not summed into laborHours. Those answer different questions, and `laborHours` is the
    // denominator the revenue beside it divides by — adding borrowed hours to it would make
    // revenue-per-hour wrong in the other direction.
    expect(crewA?.laborHours).toBe('4.07')
    expect(crewA?.assistHours).toBe('1.25')
    // Crew B helped nobody, so they carry no assist figure rather than a '0.00' that reads as a
    // measurement of nothing.
    expect(board.crews.find((c) => c.name === 'Crew B')?.assistHours).toBeNull()
  })

  it('gives a column to a crew whose whole day was helping someone else', () => {
    // A crew who finished early, drove over and spent the afternoon on another route has NO stops of
    // their own. Grouping by stops alone means they appear nowhere — their hours are recorded and the
    // one screen that reports the day's work says they did none.
    const board = assembleDayBoard({
      date: '2026-08-23',
      stops: [stop({ visitId: 'b1', assignedCrewLabel: 'Crew B', status: 'complete' })],
      laborHoursByCrew: new Map([['Crew B', '9.45']]),
      assistHoursByCrew: new Map([['Crew C', '3.50']]),
      unbilled: EMPTY_UNBILLED,
      canReadMoney: false,
    })

    const crewC = board.crews.find((c) => c.name === 'Crew C')
    expect(crewC).toBeDefined()
    expect(crewC?.assistHours).toBe('3.50')
    // No stops, no own hours — the same shape as a crew whose day has not started, which the
    // renderer already handles.
    expect(crewC?.stops).toEqual([])
    expect(crewC?.laborHours).toBeNull()
    expect(crewC?.completeCount).toBe(0)
    // And it must not invent work: the day's stop count is unchanged by the extra column.
    expect(board.crews.flatMap((c) => c.stops)).toHaveLength(1)
  })
})
