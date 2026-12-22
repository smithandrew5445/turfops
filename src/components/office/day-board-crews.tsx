import Link from 'next/link'
import { Ban, HandHelping } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Panel, PanelBody, PanelFooter, PanelHeader } from '@/components/ui/panel'
import { formatMicros } from '@/lib/money'
import { cn } from '@/lib/utils'
import { CREW_SWATCH } from './property-list-view-model'
import type { BoardCrew, BoardStop, BoardStopStatus } from './day-board-view-model'

// THE DAY'S ROUTE, AT OFFICE FIDELITY — one column per crew.
//
// HOW MUCH DETAIL, AND WHY THIS MUCH. The crew screen answers "what is my next stop and how do I
// work it": gate codes, drive time, a maps handoff, a scope checklist, one stop filling the
// screen. The office question is different — "is the day on track and does anything need me" — and
// it is answered by SHAPE more than by detail. So a row here is four things: where, who, when, and
// what it earned. Nothing about how to do the work, because the office is not doing it, and every
// working field copied over would make this the crew screen with money bolted on, which answers
// the office's question worse than a dense table does.
//
// The office user still gets the full detail — one click away, on the property record that already
// exists. A board is an index, not a replacement for the record.
//
// GROUPED BY CREW, NOT BY TIME. A crew is who an owner calls. A single time-ordered list of 11
// stops reads as one undifferentiated day and hides the thing that actually matters at a glance:
// that one crew is three stops from done and the other has barely started.
//
// Server Components. Still no 'use client' HERE: the scheduling controls arrive as an already-
// rendered node through `scheduleActionsFor`, so this module keeps no knowledge of a client island
// and the row layout stays a server render. The board ships JavaScript only for the rows that can
// actually be acted on (TURF-024).

/** Status → badge tone. A lookup, never a per-screen decision (see badge.tsx). */
const STATUS_TONE: Record<BoardStopStatus, 'complete' | 'accent' | 'skipped' | 'idle'> = {
  complete: 'complete',
  // The in-progress stop is the one live thing on the board — the hi-vis accent, spent once per
  // crew, is what makes "where are they right now" answerable without reading.
  in_progress: 'accent',
  skipped: 'skipped',
  scheduled: 'idle',
}

const STATUS_LABEL: Record<BoardStopStatus, string> = {
  complete: 'Done',
  in_progress: 'On site',
  skipped: 'Skipped',
  scheduled: 'Scheduled',
}

/**
 * Renders the scheduling controls for one stop, or nothing.
 *
 * A FUNCTION PROP rather than a boolean, for the same reason the property record uses one: the
 * controls are a client island and this module is a Server Component. Passing `canSchedule` would
 * force this file to import the client component and decide when to show it; passing a renderer
 * keeps that decision on the page, where the permission was actually resolved.
 */
export type StopActionsRenderer = (stop: BoardStop) => React.ReactNode

/**
 * Renders the reorder controls for one stop, or nothing (TURF-068).
 *
 * SEPARATE FROM `StopActionsRenderer` and takes the WHOLE CREW plus an index, because a reorder is
 * not a property of one stop the way a reschedule is: the action submits the crew's entire intended
 * order, so the renderer needs every sibling and this row's place among them. Folding it into the
 * existing renderer would mean either passing the crew to both or having the reschedule controls
 * receive context they have no use for.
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
    <Panel>
      <PanelHeader
        titleId={headingId}
        // A STRING. `PanelHeader` spreads `React.ComponentProps<'div'>`, whose DOM `title` is
        // `string`, so a decorated heading is a type error in a primitive I do not own. The crew
        // swatch moves to `action` instead of being dropped: it is the shared colour key that ties
        // a crew to its rows on the property list, and colour is never the only carrier here —
        // the name is the heading.
        title={crew.name}
        action={
          <span className="flex items-center gap-2">
            {crew.isWorking ? (
              <Badge tone="accent" size="sm">
                Working
              </Badge>
            ) : null}
            {/* From the same pure hash the property list uses — one crew wears one colour on every
                screen (properties-list.ts § crewToneFor). */}
            <span
              aria-hidden="true"
              className={cn('size-2.5 shrink-0 rounded-sm', CREW_SWATCH[crew.tone])}
            />
          </span>
        }
      />

      <PanelBody className="border-b border-hairline py-2.5">
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
          <span className="tabular text-ink">
            <span className="font-display text-lg font-bold">{crew.completeCount}</span>
            <span className="text-ink-muted">/{crew.stops.length} done</span>
          </span>
          {crew.remainingCount > 0 ? (
            <span className="tabular text-ink-muted">{crew.remainingCount} to go</span>
          ) : null}
          {/* HOURS, NOT REVENUE PER HOUR — still. `visits.crew_size` HAS now landed (TURF-020), so
              the honest ratio is finally computable, and it is still deliberately absent here for a
              second reason the column did not fix: this crew's `labor_hours` is scoped to their own
              completed stops, while an assist means hours they worked are on another crew's visit and
              hours on THIS crew's stops were worked by someone else. Both figures are shown; the
              quotient is not invented, because a per-hour number on a day with cross-crew help would
              be wrong in a direction nobody could see. Slice 6 owns that screen. */}
          {crew.laborHours === null ? null : (
            <span className="tabular text-ink-muted">{crew.laborHours} hrs logged</span>
          )}
          {/* HELPING ANOTHER CREW (TURF-045). Its own figure rather than folded into the total: these
              hours are real work by this crew and they belong to another crew's stop, so blending
              them would make the count beside them ("3/5 done") disagree with the hours in a way
              that reads as a data error. Before this the hours appeared NOWHERE — a crew's day could
              be understated by a quarter with nothing on screen to suggest it. */}
          {crew.assistHours === null ? null : (
            <span className="tabular text-ink-muted">
              + {crew.assistHours} hrs helping another crew
            </span>
          )}
          {crew.completeRevenueMicros === undefined ? null : (
            <span className="tabular ml-auto font-medium text-ink">
              {formatMicros(crew.completeRevenueMicros)}
            </span>
          )}
        </p>
      </PanelBody>

      <ol aria-labelledby={headingId} className="divide-y divide-hairline">
        {crew.stops.map((stop, index) => (
          <StopRow
            key={stop.visitId}
            stop={stop}
            actions={scheduleActionsFor?.(stop)}
            reorder={reorderActionsFor?.(crew, index)}
          />
        ))}
      </ol>

      {crew.completeRevenueMicros === undefined ? null : (
        <PanelFooter>
          Revenue counts completed stops only — a scheduled stop has not earned anything yet.
        </PanelFooter>
      )}
    </Panel>
  )
}

/**
 * One stop.
 *
 * The whole row is not a link — the ADDRESS is. A row-sized click target would swallow the
 * customer link beside it, and "open in new tab" on a div does not work.
 */
function StopRow({
  stop,
  actions,
  reorder,
}: {
  stop: BoardStop
  actions?: React.ReactNode
  reorder?: React.ReactNode
}) {
  return (
    <li
      className={cn(
        'px-4 py-2.5',
        // The live stop is tinted, not bordered: a left border would misalign with the panel's
        // own hairlines at this density.
        stop.status === 'in_progress' && 'bg-sunken',
        stop.isOnHold && 'bg-danger-soft',
      )}
    >
      <div className="flex items-baseline gap-2">
        {/* On an on-hold row's danger tint, --ink-subtle measures 4.1:1; --ink-muted clears AA. */}
        <span
          aria-hidden="true"
          className={cn('tabular w-5 shrink-0 text-xs', stop.isOnHold ? 'text-ink-muted' : 'text-ink-subtle')}
        >
          {stop.sequence}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <Link href={`/properties/${stop.propertyId}`} className="font-medium text-ink hover:underline">
              {stop.addressLine1}
            </Link>
            <span className={cn('text-xs', stop.isOnHold ? 'text-ink-muted' : 'text-ink-subtle')}>{stop.city}</span>
          </p>
          <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-sm text-ink-muted">
            <span>{stop.customerName}</span>
            <span aria-hidden="true">·</span>
            <span>{stop.serviceLabel}</span>
            {/* The clock, only once there is one. A completed stop shows the span it took; a live
                one shows when they arrived, which is the number that tells an owner whether to
                worry. A scheduled stop shows nothing rather than a fabricated ETA — arrival is a
                recorded fact here, not a prediction (there is no routing engine, by design). */}
            {stop.arrivalLabel === null ? null : (
              <span className="tabular">
                {stop.departureLabel === null
                  ? `in at ${stop.arrivalLabel}`
                  : `${stop.arrivalLabel}–${stop.departureLabel}`}
              </span>
            )}
          </p>
          {stop.assistingCrews.length > 0 ? (
            // CROSS-CREW HELP, per visit and not per property (CLAUDE.md § Job costing). This is
            // where an owner notices it, because it is the reason a crew's stop count and its
            // logged hours disagree.
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
              <HandHelping aria-hidden="true" className="size-3.5" />
              Helped by {stop.assistingCrews.join(', ')}
            </p>
          ) : null}
          {stop.isOnHold ? (
            <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-danger-ink uppercase">
              <Ban aria-hidden="true" className="size-3.5" />
              Account on hold
            </p>
          ) : null}
          {/* LAST IN THE ROW, BELOW THE HOLD. The hold is the signal and must stay the loudest thing
              here, so the control that acts on it sits underneath rather than competing with it —
              and on a held stop this is precisely the useful adjacency: "do not work this" and
              "cancel it" one line apart, which is the action an owner takes on a suspended account
              that is still on today's route. */}
          {actions}
          {/* THE REORDER PAIR, BELOW the reschedule disclosure (TURF-068). Order of precedence on a
              dense row: the hold warning is the signal, then the action that changes WHETHER the stop
              happens, then the one that changes only WHEN in the day it happens. Two small icon
              buttons add no line of text to the scan and nothing coloured. */}
          {reorder}
        </div>

        <div className="flex shrink-0 items-baseline gap-3">
          {stop.revenueMicros === undefined || stop.revenueMicros === null ? (
            // Absent and null are DIFFERENT FACTS and both land here rendering nothing, which is
            // correct for this row: a scheduled stop has no revenue yet, and a seasonal-flat snow
            // push bills the season rather than the push. A "$0.00" would read as free work.
            null
          ) : (
            <span className="tabular text-sm font-medium text-ink">
              {formatMicros(stop.revenueMicros)}
            </span>
          )}
          <Badge tone={STATUS_TONE[stop.status]} size="sm">
            {STATUS_LABEL[stop.status]}
          </Badge>
        </div>
      </div>
    </li>
  )
}
