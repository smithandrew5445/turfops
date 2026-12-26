import type { BoardCrew, BoardStop, BoardStopStatus } from '@/components/office/day-board-view-model'

// THE LANDING PAGE'S PICTURE: a made-up snow night, drawn by the real board component, so the page
// cannot show a product that no longer looks like this. Fixed rather than read from the database: a
// public page should not depend on a seed, or show an empty board on a quiet Sunday.

const clock = (time: string) => Date.parse(`2026-01-14T${time}:00-06:00`)

type SampleStop = [address: string, from?: string, to?: string]

function crew(name: string, tone: BoardCrew['tone'], samples: readonly SampleStop[]): BoardCrew {
  const stops = samples.map(([addressLine1, from, to], index): BoardStop => {
    const status: BoardStopStatus =
      from === undefined ? 'scheduled' : to === undefined ? 'in_progress' : 'complete'
    return {
      visitId: `${name}-${index}`,
      sequence: index + 1,
      assignedCrewLabel: name,
      propertyId: '',
      addressLine1,
      city: '',
      customerId: '',
      customerName: '',
      serviceLabel: 'Snow',
      divisionName: 'Snow',
      status,
      arrivalLabel: from === undefined ? null : `${from}am`,
      departureLabel: to === undefined ? null : `${to}am`,
      arrivalAtMs: from === undefined ? null : clock(from.padStart(5, '0')),
      departureAtMs: to === undefined ? null : clock(to.padStart(5, '0')),
      isOnHold: false,
      assistingCrews: [],
    }
  })
  return {
    name,
    tone,
    stops,
    completeCount: stops.filter((stop) => stop.status === 'complete').length,
    remainingCount: stops.filter((stop) => stop.status !== 'complete').length,
    isWorking: stops.some((stop) => stop.status === 'in_progress'),
    laborHours: null,
    assistHours: null,
  }
}

export const SAMPLE_SHIFT: readonly BoardCrew[] = [
  crew('Crew A', 'snow', [
    ['1418 Kestrel Ridge Ln', '3:10', '3:40'],
    ['1530 Thistledown Ct', '3:50', '4:25'],
    ['2207 Birch Hollow Way', '4:35', '5:20'],
    ['411 Arden Pl', '5:30'],
    ['880 Market Sq'],
    ['100 Ridgeline Commons Dr'],
  ]),
  crew('Crew B', 'complete', [
    ['300 Ridgeline Commons Dr', '2:15', '4:05'],
    ['7700 Quarry Rd', '4:20', '5:40'],
    ['19200 Old Mill Rd'],
    ['1 Civic Center Dr'],
  ]),
]
