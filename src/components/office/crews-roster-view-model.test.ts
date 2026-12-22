import { describe, expect, it } from 'vitest'

import {
  buildCrewDay,
  buildCrewRoster,
  findSimilarName,
  STALE_AFTER_DAYS,
  type RosterRow,
  type TruckRow,
} from './crews-roster-view-model'

const TODAY = '2026-08-21'
const CREW_A = { id: 'a', name: 'Crew A', isActive: true, confirmedOn: null }
const CREW_B = { id: 'b', name: 'Crew B', isActive: true, confirmedOn: null }

let nextId = 0
function person(overrides: Partial<RosterRow> = {}): RosterRow {
  nextId += 1
  return {
    id: `row-${nextId}`,
    crewId: 'a',
    firstName: 'Test',
    lastName: 'Person',
    employmentType: 'employee',
    assignedOn: '2026-08-01',
    releasedOn: null,
    ...overrides,
  }
}

const cardFor = (rows: RosterRow[], today = TODAY) => buildCrewRoster([CREW_A], rows, today).crews[0]!

describe('buildCrewRoster', () => {
  it('counts the last day as a day on the crew', () => {
    expect(cardFor([person({ releasedOn: TODAY })]).people).toHaveLength(1)
    const roster = buildCrewRoster([CREW_A], [person({ releasedOn: '2026-08-20' })], TODAY)
    expect(roster.crews[0]!.people).toHaveLength(0)
    expect(roster.past).toMatchObject([{ crewName: 'Crew A', releasedOn: '2026-08-20' }])
  })

  it('dates the roster by its latest change, including somebody leaving', () => {
    const rows = [
      person({ assignedOn: '2026-04-06' }),
      person({ assignedOn: '2026-04-06', releasedOn: '2026-07-10' }),
    ]
    expect(cardFor(rows).asOf).toBe('2026-07-10')
  })

  it('does not date the roster by a change that has not happened yet', () => {
    const rows = [person({ assignedOn: '2026-04-06' }), person({ assignedOn: '2026-08-30' })]
    expect(cardFor(rows).asOf).toBe('2026-04-06')
    expect(cardFor(rows).people).toHaveLength(2)
  })

  it('does not let one crew’s change make another look fresh', () => {
    const roster = buildCrewRoster(
      [CREW_A, CREW_B],
      [person({ assignedOn: '2026-01-05' }), person({ crewId: 'b', assignedOn: '2026-08-20' })],
      TODAY,
    )
    expect(roster.crews.map((crew) => crew.isStale)).toEqual([true, false])
  })

  it('asks whether it is still right only after the threshold has passed', () => {
    expect(STALE_AFTER_DAYS).toBe(120)
    // 2026-04-23 is 120 days before 2026-08-21.
    expect(cardFor([person({ assignedOn: '2026-04-23' })]).isStale).toBe(false)
    expect(cardFor([person({ assignedOn: '2026-04-22' })]).isStale).toBe(true)
  })

  it('does not call an empty crew stale', () => {
    expect(cardFor([]).asOf).toBeNull()
    expect(
      cardFor([person({ assignedOn: '2025-04-01', releasedOn: '2025-10-30' })]).isStale,
    ).toBe(false)
  })

  it('shows a retired crew only while somebody is still on it', () => {
    const retired = { ...CREW_A, isActive: false }
    expect(buildCrewRoster([retired], [person()], TODAY).crews).toHaveLength(1)
    expect(buildCrewRoster([retired], [], TODAY).crews).toHaveLength(0)
  })
})

describe('confirming a roster', () => {
  const confirmed = (confirmedOn: string) =>
    buildCrewRoster([{ ...CREW_A, confirmedOn }], [person({ assignedOn: '2026-01-05' })], TODAY)
      .crews[0]!

  it('stops the question for a season, and keeps the date of the last change', () => {
    expect(confirmed('2026-08-01')).toMatchObject({
      asOf: '2026-01-05',
      confirmedOn: '2026-08-01',
      isStale: false,
    })
    expect(confirmed('2026-04-22').isStale).toBe(true)
  })

  it('ignores a confirmation older than the last change', () => {
    expect(confirmed('2026-01-04').confirmedOn).toBeNull()
  })
})

describe('people offered again', () => {
  it('lists each past person once, from their latest time, and nobody on a crew now', () => {
    const { returning } = buildCrewRoster(
      [CREW_A],
      [
        person({ firstName: 'Back', assignedOn: '2025-04-01', releasedOn: '2025-10-30' }),
        person({
          firstName: 'BACK',
          assignedOn: '2026-04-01',
          releasedOn: '2026-07-01',
          employmentType: 'seasonal',
        }),
        person({ firstName: 'Here', assignedOn: '2025-04-01', releasedOn: '2025-10-30' }),
        person({ firstName: 'Here' }),
      ],
      TODAY,
    )
    expect(returning).toMatchObject([{ name: 'BACK Person', employmentType: 'seasonal' }])
  })
})

describe('findSimilarName', () => {
  const known = ['Rosa Ibáñez', 'Al Lee']

  it.each(['Rosa Ibanez', 'Rosa Ibáñes', 'Roas Ibáñez', 'Al Leed'])('catches %s', (name) => {
    expect(findSimilarName(name, known)).not.toBeNull()
  })

  it.each(['rosa ibáñez', 'Rosa Marsh', 'Al Bee Lee', 'Cy Lee'])('lets %s through', (name) => {
    expect(findSimilarName(name, known)).toBeNull()
  })
})

describe('buildCrewDay', () => {
  const truck = (overrides: Partial<TruckRow>): TruckRow => ({
    id: 'truck',
    crewId: 'a',
    name: 'Truck 1',
    assignedOn: '2026-04-06',
    releasedOn: null,
    ...overrides,
  })
  const on = (day: string, people: RosterRow[], trucks: TruckRow[], crews = [CREW_A, CREW_B]) =>
    buildCrewDay(crews, people, trucks, [], day).map((crew) => ({
      crew: crew.name,
      people: crew.people.map((row) => row.firstName),
      trucks: crew.trucks.map((row) => row.name),
    }))

  it('puts a hand-over day with the new crew only, for people and trucks alike', () => {
    const people = [
      person({ firstName: 'Mover', assignedOn: '2026-04-06', releasedOn: '2026-06-04' }),
      person({ firstName: 'Mover', crewId: 'b', assignedOn: '2026-06-05' }),
    ]
    const trucks = [
      truck({ releasedOn: '2026-06-04' }),
      truck({ crewId: 'b', assignedOn: '2026-06-05' }),
    ]
    const nobody = { people: [], trucks: [] }
    const both = { people: ['Mover'], trucks: ['Truck 1'] }
    expect(on('2026-06-04', people, trucks)).toEqual([
      { crew: 'Crew A', ...both },
      { crew: 'Crew B', ...nobody },
    ])
    expect(on('2026-06-05', people, trucks)).toEqual([
      { crew: 'Crew A', ...nobody },
      { crew: 'Crew B', ...both },
    ])
  })

  it('keeps a crew that has people and no truck', () => {
    expect(on('2026-08-10', [person({ firstName: 'Solo' })], [], [CREW_A])).toEqual([
      { crew: 'Crew A', people: ['Solo'], trucks: [] },
    ])
  })

  it('includes a crew retired since, only on days it had somebody', () => {
    const retired = { ...CREW_A, isActive: false }
    const people = [person({ assignedOn: '2025-04-01', releasedOn: '2025-10-30' })]
    expect(on('2025-06-05', people, [], [retired])).toHaveLength(1)
    expect(on('2026-06-05', people, [], [retired])).toHaveLength(0)
  })

  it('keeps what the crew wrote apart from its usual people, even for a crew retired since', () => {
    const retired = { ...CREW_A, isActive: false }
    const stops = [
      { crewId: 'a', names: 'Sam, Alex' },
      { crewId: 'a', names: 'SAM, ALEX' },
      { crewId: 'a', names: 'Sam' },
      { crewId: 'a', names: null },
      { crewId: null, names: 'No crew' },
    ]
    expect(buildCrewDay([retired], [], [], stops, '2026-06-05')).toMatchObject([
      {
        people: [],
        wrote: [
          { names: 'Sam, Alex', stops: 2 },
          { names: 'Sam', stops: 1 },
        ],
        finishedStops: 4,
      },
    ])
  })

  it('dates the people by the last change before that day, not since', () => {
    const people = [person({ assignedOn: '2026-04-06' }), person({ assignedOn: '2026-07-01' })]
    expect(buildCrewDay([CREW_A], people, [], [], '2026-06-05')[0]?.peopleAsOf).toBe('2026-04-06')
  })
})
