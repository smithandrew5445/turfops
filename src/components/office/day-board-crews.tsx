import Link from 'next/link'
import { Ban, HandHelping } from 'lucide-react'
import { formatMicros } from '@/lib/money'
import { cn } from '@/lib/utils'
import { CREW_OUTLINE, CREW_SWATCH } from './property-list-view-model'
import type { BoardCrew, BoardStop, BoardStopStatus } from './day-board-view-model'

// THE DAY'S ROUTE, AT OFFICE FIDELITY: one column per crew, because a crew is who an owner calls.
//
// A row is where, who, when and what it earned. Gate codes, scope and drive time stay on the crew
// screen: the office is not doing the work, and the full record is one click away on the property.
//
// Server Components. The scheduling and reorder controls arrive already rendered, so this module
// knows nothing about a client island and the page keeps the permission decision (TURF-024).

const STATUS_LABEL: Record<BoardStopStatus, string> = {
  complete: 'Done',
  in_progress: 'On site',
  skipped: 'Skipped',
  scheduled: 'Scheduled',
}

const STATUS_TEXT: Record<BoardStopStatus, string> = {
  complete: 'text-ink-muted',
  in_progress: 'font-semibold text-ink',
  skipped: 'font-semibold text-skipped-ink',
  scheduled: 'text-ink-muted',
}

/** Renders the scheduling controls for one stop, or nothing. */
export type StopActionsRenderer = (stop: BoardStop) => React.ReactNode

/**
 * Renders the reorder controls for one stop, or nothing (TURF-068).
 *
 * Takes the whole crew because the action submits the crew's entire intended order, so the renderer
 * needs every sibling as well as this row's place among them.
 */
export type StopReorderRenderer = (crew: BoardCrew, index: number) => React.ReactNode

export function CrewColumn({
  crew,
  scheduleActionsFor,
  reorderActionsFor,
}: {
  crew: BoardCrew
  scheduleActionsFor?: StopActionsRenderer
  reorderActionsFor?: StopReorderRenderer
}) {
  const headingId = `crew-${crew.name.replace(/\s+/g, '-').toLowerCase()}`

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="lettering text-2xl leading-tight font-bold text-ink">
          {crew.name}
        </h2>
        {crew.completeRevenueMicros === undefined ? null : (
          <span className="lettering tabular text-xl font-semibold text-ink">
            {formatMicros(crew.completeRevenueMicros)}
          </span>
        )}
      </div>

      {/* HOURS, NOT REVENUE PER HOUR. `laborHours` covers this crew's own completed stops, while an
          assist puts hours on another crew's visit, so a quotient here would be wrong in a direction
          nobody could see. Assist hours are their own figure for the same reason (TURF-045). */}
      <p className="tabular flex min-h-5 flex-wrap gap-x-4 text-sm text-ink-muted">
        <span>
          {crew.completeCount} of {crew.stops.length} done
        </span>
        {crew.laborHours === null ? null : <span>{crew.laborHours} hrs logged</span>}
        {crew.assistHours === null ? null : <span>{crew.assistHours} hrs helping another crew</span>}
      </p>

      <ol
        aria-labelledby={headingId}
        className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface"
      >
        {crew.stops.map((stop, index) => (
          <StopRow
            key={stop.visitId}
            stop={stop}
            crew={crew}
            actions={scheduleActionsFor?.(stop)}
            reorder={reorderActionsFor?.(crew, index)}
          />
        ))}
      </ol>
    </section>
  )
}

/** One stop. The ADDRESS is the link, not the row: "open in new tab" on a div does not work. */
function StopRow({
  stop,
  crew,
  actions,
  reorder,
}: {
  stop: BoardStop
  crew: BoardCrew
  actions?: React.ReactNode
  reorder?: React.ReactNode
}) {
  return (
    <li className={cn('group flex gap-3 px-3 py-2', stop.isOnHold && 'bg-danger-soft')}>
      <div className="relative w-7 shrink-0">
        <StopMarker stop={stop} crew={crew} canReorder={Boolean(reorder)} />
        {/* THE REORDER PAIR SHARES THE NUMBER'S SPACE, because the number is what it changes. It
            appears on hover or keyboard focus, and stays put after a rejected move so its message is
            readable. A touch screen has no hover, so there it always shows, below the number. */}
        {reorder ? (
          <div className="transition-opacity [@media(hover:hover)]:absolute [@media(hover:hover)]:inset-x-0 [@media(hover:hover)]:top-0 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:has-[[role=status]]:opacity-100">
            {reorder}
          </div>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <Link
            href={`/properties/${stop.propertyId}`}
            className="lettering text-lg leading-snug font-semibold text-ink hover:underline"
          >
            {stop.addressLine1}
          </Link>
          {/* Recorded times only. A scheduled stop shows no time rather than an invented one. */}
          {stop.arrivalLabel === null ? null : (
            <span className="tabular shrink-0 text-sm text-ink">
              {stop.departureLabel === null
                ? `in at ${stop.arrivalLabel}`
                : `${stop.arrivalLabel}–${stop.departureLabel}`}
            </span>
          )}
        </div>

        <div className="flex items-baseline justify-between gap-3 text-sm text-ink-muted">
          <p className="flex min-w-0 flex-wrap gap-x-3">
            <span>{stop.customerName}</span>
            <span>{stop.serviceLabel}</span>
          </p>
          <p className="tabular flex shrink-0 gap-3">
            <span className={STATUS_TEXT[stop.status]}>{STATUS_LABEL[stop.status]}</span>
            {/* Absent and null both render nothing: a seasonal-flat push bills the season, so a
                "$0.00" here would read as free work. */}
            {stop.revenueMicros === undefined || stop.revenueMicros === null ? null : (
              <span className="font-medium text-ink">{formatMicros(stop.revenueMicros)}</span>
            )}
          </p>
        </div>

        {stop.assistingCrews.length > 0 ? (
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
            <HandHelping aria-hidden="true" className="size-3.5" />
            Helped by {stop.assistingCrews.join(', ')}
          </p>
        ) : null}
        {stop.isOnHold ? (
          <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-danger-ink">
            <Ban aria-hidden="true" className="size-3.5" />
            Account on hold
          </p>
        ) : null}
        {/* Below the hold: the warning is the signal, and this is what an owner does about it. */}
        {actions}
      </div>
    </li>
  )
}

/** The stop's number, filled once worked: the same mark the timeline above uses for it. */
function StopMarker({
  stop,
  crew,
  canReorder,
}: {
  stop: BoardStop
  crew: BoardCrew
  canReorder: boolean
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'lettering tabular flex size-7 items-center justify-center rounded-sm border-2 text-base font-semibold',
        stop.status === 'complete' && cn('text-white', CREW_SWATCH[crew.tone], CREW_OUTLINE[crew.tone]),
        stop.status === 'in_progress' && cn('bg-surface text-ink', CREW_OUTLINE[crew.tone]),
        (stop.status === 'scheduled' || stop.status === 'skipped') &&
          'border-hairline-strong bg-surface text-ink-muted',
        stop.status === 'skipped' && 'line-through',
        canReorder &&
          '[@media(hover:hover)]:group-focus-within:invisible [@media(hover:hover)]:group-hover:invisible',
      )}
    >
      {stop.sequence}
    </span>
  )
}
