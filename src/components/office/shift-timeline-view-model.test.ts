import { describe, expect, it } from 'vitest'

import type { BoardCrew, BoardStop } from './day-board-view-model'
import { buildShiftTimeline } from './shift-timeline-view-model'

const at = (time: string) => Date.parse(`2026-12-26T${time}:00-06:00`)

function stop(visitId: string, overrides: Partial<BoardStop> = {}): BoardStop {
  return {
    visitId,
    sequence: 1,
    assignedCrewLabel: 'Crew A',
    propertyId: `prop-${visitId}`,
    addressLine1: '1418 Kestrel Ridge Ln',
    city: 'Larkhaven',
    customerId: `cust-${visitId}`,
    customerName: 'Marge Hollen',
    serviceLabel: 'Snow',
    divisionName: 'Snow',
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

const done = (id: string, from: string, to: string) =>
  stop(id, { status: 'complete', arrivalAtMs: at(from), departureAtMs: at(to) })

function crew(name: string, stops: readonly BoardStop[]): BoardCrew {
  return {
    name,
    tone: 'snow',
    stops,
    completeCount: 0,
    remainingCount: 0,
    isWorking: false,
    laborHours: null,
    assistHours: null,
  }
}

describe('buildShiftTimeline', () => {
  it('puts every crew on the same clock, so 4am lines up between lanes', () => {
    const { ticks, lanes } = buildShiftTimeline([
      crew('Crew A', [done('a', '04:00', '05:00')]),
      crew('Crew B', [done('b', '02:00', '04:00')]),
    ])

    expect(ticks.map((tick) => tick.label)).toEqual(['2am', '3am', '4am'])
    expect(lanes[0]?.blocks[0]?.leftPercent).toBeCloseTo(66.67, 1)
    expect(lanes[0]?.blocks[0]?.widthPercent).toBeCloseTo(33.33, 1)
    expect(lanes[1]?.blocks[0]?.leftPercent).toBe(0)
  })

  it('queues scheduled stops in route order instead of guessing a time for them', () => {
    const { lanes } = buildShiftTimeline([
      crew('Crew A', [done('a', '04:00', '05:00'), stop('b'), stop('c')]),
    ])

    expect(lanes[0]?.blocks.map((block) => block.stop.visitId)).toEqual(['a'])
    expect(lanes[0]?.queue.map((queued) => queued.visitId)).toEqual(['b', 'c'])
  })

  it('runs an open stop to the end of the clock and leaves it room to be seen', () => {
    const { lanes } = buildShiftTimeline([
      crew('Crew A', [stop('a', { status: 'in_progress', arrivalAtMs: at('05:55') })]),
    ])

    const block = lanes[0]?.blocks[0]
    expect(block?.isOpen).toBe(true)
    expect((block?.leftPercent ?? 0) + (block?.widthPercent ?? 0)).toBeCloseTo(100)
    expect(block?.widthPercent).toBeGreaterThan(25)
  })

  it('has no clock before the first arrival, and still queues the work', () => {
    const { ticks, lanes } = buildShiftTimeline([crew('Crew A', [stop('a')])])

    expect(ticks).toEqual([])
    expect(lanes[0]?.blocks).toEqual([])
    expect(lanes[0]?.queue).toHaveLength(1)
  })

  it('counts a finished stop with no arrival, which it cannot draw', () => {
    const { lanes } = buildShiftTimeline([crew('Crew A', [stop('a', { status: 'complete' })])])

    expect(lanes[0]?.untimedCount).toBe(1)
    expect(lanes[0]?.queue).toEqual([])
  })

  it('keeps a shift that crosses midnight in order', () => {
    const { ticks } = buildShiftTimeline([
      crew('Crew A', [
        stop('a', {
          status: 'complete',
          arrivalAtMs: at('00:10') - 3_600_000,
          departureAtMs: at('01:00'),
        }),
      ]),
    ])

    expect(ticks.map((tick) => tick.label)).toEqual(['11pm', '12am'])
  })

  it('thins the hour labels on a long day', () => {
    const { ticks } = buildShiftTimeline([crew('Crew A', [done('a', '06:00', '18:00')])])

    expect(ticks.map((tick) => tick.label)).toEqual(['6am', '8am', '10am', '12pm', '2pm', '4pm'])
  })
})
