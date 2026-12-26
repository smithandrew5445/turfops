import { cn } from '@/lib/utils'
import type { BoardCrew } from './day-board-view-model'
import { CREW_OUTLINE, CREW_SWATCH } from './property-list-view-model'
import { buildShiftTimeline, type TimelineBlock, type TimelineLane } from './shift-timeline-view-model'

/** Three columns on a desk; on a phone each lane stacks, so the clock gets the full width. */
const LANE_GRID = 'grid gap-x-4 sm:grid-cols-[6.5rem_minmax(0,3fr)_minmax(8rem,1fr)]'

/** Narrower than this, a block has room for its stop number and nothing else. */
const MIN_PERCENT_FOR_ADDRESS = 20

// THE SHIFT AT A GLANCE: one lane per crew on one shared clock, then what each has left.
//
// HIDDEN FROM ASSISTIVE TECHNOLOGY, because it adds no fact. Every stop, time and status here is
// text in the crew lists directly below, in the same order; announcing both would read the day out
// twice. For the same reason nothing in it is a link or takes focus.
export function ShiftTimeline({ crews }: { crews: readonly BoardCrew[] }) {
  const { ticks, lanes } = buildShiftTimeline(crews)

  return (
    <div aria-hidden="true" className="border-y border-hairline-strong py-3">
      <div className={cn(LANE_GRID, 'text-xs text-ink-muted')}>
        <span className="hidden sm:block" />
        <div className="relative h-5">
          {ticks.map((tick) => (
            <span
              key={tick.atMs}
              className="tabular absolute top-0 pl-1.5"
              style={{ left: `${tick.leftPercent}%` }}
            >
              {tick.label}
            </span>
          ))}
        </div>
        <span className="hidden sm:block">Still to go</span>
      </div>

      {lanes.map((lane) => (
        <div
          key={lane.crew.name}
          className={cn(LANE_GRID, 'items-stretch')}
        >
          <div className="flex items-baseline gap-x-3 pt-3 sm:flex-col sm:justify-center sm:py-2">
            <span className="lettering text-xl leading-none font-bold text-ink">{lane.crew.name}</span>
            <span className="tabular text-xs text-ink-muted sm:mt-1">
              {lane.crew.completeCount} of {lane.crew.stops.length} done
            </span>
          </div>

          <div className="relative min-h-14">
            {ticks.map((tick) => (
              <span
                key={tick.atMs}
                className="absolute inset-y-0 border-l border-hairline-strong"
                style={{ left: `${tick.leftPercent}%` }}
              />
            ))}
            {lane.blocks.map((block) => (
              <Block key={block.stop.visitId} block={block} crew={lane.crew} />
            ))}
            {lane.blocks.length === 0 ? (
              <span className="absolute inset-y-0 left-1.5 flex items-center text-sm text-ink-muted">
                No arrivals recorded yet
              </span>
            ) : null}
          </div>

          <Queue lane={lane} />
        </div>
      ))}
    </div>
  )
}

function Block({ block, crew }: { block: TimelineBlock; crew: BoardCrew }) {
  const { stop, leftPercent, widthPercent, isOpen } = block

  return (
    <span
      title={`${stop.sequence}. ${stop.addressLine1}, ${stop.arrivalLabel ?? ''}${
        stop.departureLabel === null ? '' : ` to ${stop.departureLabel}`
      }`}
      className={cn(
        'lettering absolute inset-y-2 flex min-w-6 items-center gap-2 overflow-hidden rounded-sm border-2 px-1.5 text-base font-semibold whitespace-nowrap',
        CREW_OUTLINE[crew.tone],
        // An open stop is an outline with no right edge: work under way, end not known.
        isOpen ? 'rounded-r-none border-r-0 bg-surface text-ink' : cn('text-white', CREW_SWATCH[crew.tone]),
      )}
      // The 2px gap keeps back-to-back stops from merging into one long one.
      style={{ left: `${leftPercent}%`, width: `calc(${widthPercent}% - 2px)` }}
    >
      <span className="tabular">{stop.sequence}</span>
      {isOpen ? <span className="truncate">On site</span> : null}
      {!isOpen && widthPercent >= MIN_PERCENT_FOR_ADDRESS ? (
        <span className="truncate font-medium">{stop.addressLine1}</span>
      ) : null}
    </span>
  )
}

function Queue({ lane }: { lane: TimelineLane }) {
  return (
    <div className="flex flex-wrap content-center items-center gap-1 py-2">
      {lane.queue.length === 0 ? null : (
        <span className="mr-2 text-xs text-ink-muted sm:hidden">Still to go</span>
      )}
      {lane.queue.map((stop) => (
        <span
          key={stop.visitId}
          title={`${stop.sequence}. ${stop.addressLine1}${stop.isOnHold ? ' (on hold)' : ''}`}
          className={cn(
            'lettering tabular flex size-7 items-center justify-center rounded-sm border text-base font-semibold',
            stop.isOnHold
              ? 'border-danger bg-danger-soft text-danger-ink line-through'
              : 'border-hairline-strong bg-surface text-ink',
          )}
        >
          {stop.sequence}
        </span>
      ))}
      {lane.queue.length === 0 ? <span className="text-sm text-ink-muted">Nothing left</span> : null}
      {lane.untimedCount === 0 ? null : (
        <span className="w-full text-xs text-ink-muted">{lane.untimedCount} done with no times</span>
      )}
    </div>
  )
}
