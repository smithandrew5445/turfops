import { formatTime } from '@/lib/datetime'
import type { BoardCrew, BoardStop } from './day-board-view-model'

const HOUR_MS = 3_600_000
const HALF_HOUR_MS = HOUR_MS / 2
/** Past this many hours, a label on every hour collides with its neighbour. */
const MAX_HOURLY_LABELS = 8

export type TimelineTick = { atMs: number; label: string; leftPercent: number }

export type TimelineBlock = {
  stop: BoardStop
  leftPercent: number
  widthPercent: number
  /** Still on site: no departure is recorded, so the block has no true right-hand edge. */
  isOpen: boolean
}

export type TimelineLane = {
  crew: BoardCrew
  blocks: readonly TimelineBlock[]
  /** Not started, in route order. Has a position in the queue and never one in time. */
  queue: readonly BoardStop[]
  /** Finished with no arrival recorded, so it cannot be drawn. Counted so it is not lost. */
  untimedCount: number
}

export type ShiftTimeline = {
  /** Empty when nobody has arrived anywhere yet. */
  ticks: readonly TimelineTick[]
  lanes: readonly TimelineLane[]
}

/**
 * The crews' day on one shared clock.
 *
 * ONLY RECORDED TIMES ARE PLACED ON THE CLOCK. A scheduled stop goes in the queue because there is
 * no routing engine to estimate an arrival from (ADR-0009), and a guessed block drawn beside real
 * ones would be read as a promise.
 *
 * THE CLOCK ENDS AT THE LAST RECORDED TIME, NOT AT "NOW". A stop left open since 5am would
 * otherwise stretch the axis all day and squash every finished stop to a sliver.
 */
export function buildShiftTimeline(crews: readonly BoardCrew[]): ShiftTimeline {
  const recorded = crews
    .flatMap((crew) => crew.stops)
    .flatMap((stop) => [stop.arrivalAtMs, stop.departureAtMs])
    .filter((value): value is number => value !== null)

  const openArrivals = crews
    .flatMap((crew) => crew.stops)
    .filter(isOpen)
    .flatMap((stop) => (stop.arrivalAtMs === null ? [] : [stop.arrivalAtMs]))

  const startMs = recorded.length === 0 ? 0 : Math.floor(Math.min(...recorded) / HOUR_MS) * HOUR_MS
  let endMs = recorded.length === 0 ? 0 : Math.ceil(Math.max(...recorded) / HOUR_MS) * HOUR_MS
  // An open stop needs room to be seen, even when the crew arrived at 5:55.
  if (openArrivals.length > 0) endMs = Math.max(endMs, Math.max(...openArrivals) + HALF_HOUR_MS)
  endMs = Math.max(Math.ceil(endMs / HOUR_MS) * HOUR_MS, startMs + HOUR_MS)

  const spanMs = endMs - startMs
  const percentAt = (ms: number) => ((ms - startMs) / spanMs) * 100

  return {
    ticks: recorded.length === 0 ? [] : hourTicks(startMs, endMs, percentAt),
    lanes: crews.map((crew) => ({
      crew,
      blocks: crew.stops.flatMap((stop) => {
        if (stop.arrivalAtMs === null) return []
        const open = isOpen(stop)
        const leftPercent = percentAt(stop.arrivalAtMs)
        // A finished stop with no departure keeps its place at zero width; the row says what is known.
        const until = open ? endMs : Math.max(stop.departureAtMs ?? stop.arrivalAtMs, stop.arrivalAtMs)
        return [{ stop, leftPercent, widthPercent: percentAt(until) - leftPercent, isOpen: open }]
      }),
      queue: crew.stops.filter((stop) => stop.status === 'scheduled' && stop.arrivalAtMs === null),
      untimedCount: crew.stops.filter(
        (stop) => stop.status === 'complete' && stop.arrivalAtMs === null,
      ).length,
    })),
  }
}

function isOpen(stop: BoardStop): boolean {
  return stop.status === 'in_progress' && stop.departureAtMs === null
}

function hourTicks(
  startMs: number,
  endMs: number,
  percentAt: (ms: number) => number,
): readonly TimelineTick[] {
  const stepHours = Math.ceil((endMs - startMs) / HOUR_MS / MAX_HOURLY_LABELS)
  const ticks: TimelineTick[] = []
  // The end hour gets no tick: its label would hang outside the track.
  for (let atMs = startMs; atMs < endMs; atMs += stepHours * HOUR_MS) {
    ticks.push({
      atMs,
      label: formatTime(new Date(atMs)).replace(':00', ''),
      leftPercent: percentAt(atMs),
    })
  }
  return ticks
}
