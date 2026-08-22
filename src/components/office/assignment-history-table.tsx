import { ArrowRight } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import {
  formatSpanLength,
  type AssignmentTimelineEntry,
} from './assignment-history-view-model'

// THE HISTORY, AS CLOSED SPANS PLUS THE OPEN ONE (TURF-033) — the acceptance criterion that makes
// the 5/31 move visible, and with it the comparison the whole slice exists for:
//
//   Crew A | 36" walk-behind | 0.197 hrs/1000sqft
//   Crew A | 52" Toro        | 0.172   <- 13% faster
//
// A Server Component with no client bundle: this is a read, and every write on the page is a form.
//
// A REAL <table> WITH REAL <th scope>, not a grid of divs. This is tabular data — crew, from, to,
// how long, why — and the office reads it by scanning a column. Matching equipment-list-table.tsx.

const TH =
  'px-3 py-2 text-left font-display text-xs font-bold uppercase tracking-wide text-ink-muted'
const TD = 'px-3 py-2.5 align-top text-sm'

/**
 * A GAP ROW — judgement call 3, decided as "render them explicitly, with the number".
 *
 * green-thumb called the gap "the most useful thing in the table" and the schema says the same at
 * length: a plow's April-to-November gap is not a hole in the record, it IS the record. "We owned an
 * $8,000 V-plow, it was mounted 19 weeks and pushed 14 nights" is a real capital-allocation
 * conversation, and it exists only because the row closed on the day the blade came off.
 *
 * SO THE GAP IS A ROW WITH A NUMBER IN IT, not whitespace between two spans. Two reasons the
 * alternative fails: nobody subtracts dates by eye, so an implicit gap is an invisible one; and the
 * whole value is the SIZE of the number — "19 weeks mounted, 33 weeks on a stand" is the sentence,
 * and neither half of it can be read off a list of adjacent date ranges.
 *
 * DELIBERATELY NOT STYLED AS A WARNING. A machine on a stand in the shop is a true and ordinary
 * state in August, and a row tinted amber would teach the operator to make the gap go away by
 * back-filling an assignment that never happened. Idle tone, plain wording, no icon.
 */
function GapRow({ entry }: { entry: Extract<AssignmentTimelineEntry, { kind: 'gap' }> }) {
  const { gap } = entry
  return (
    <tr className="bg-sunken/60">
      <th scope="row" className={`${TD} text-left font-normal text-ink-muted`}>
        <span className="italic">Not assigned</span>
      </th>
      <td className={`${TD} tabular text-ink-muted`}>{gap.from}</td>
      <td className={`${TD} tabular text-ink-muted`}>
        {gap.isCurrent ? <span className="italic">still</span> : gap.to}
      </td>
      <td className={`${TD} tabular text-ink-muted`}>{formatSpanLength(gap.days)}</td>
      <td className={`${TD} text-ink-subtle`}>
        {gap.isCurrent
          ? 'On a stand in the shop, or nobody has recorded where it went.'
          : 'Off the fleet — on a stand between seasons, or in the shop.'}
      </td>
    </tr>
  )
}

function SpanRow({ entry }: { entry: Extract<AssignmentTimelineEntry, { kind: 'span' }> }) {
  const { span, days, isOpen } = entry
  return (
    <tr className={isOpen ? 'bg-accent/5' : undefined}>
      <th scope="row" className={`${TD} text-left font-semibold text-ink`}>
        <span className="flex flex-wrap items-center gap-2">
          {span.crewName}
          {isOpen ? (
            <Badge tone="complete" size="sm">
              Has it now
            </Badge>
          ) : null}
        </span>
      </th>
      <td className={`${TD} tabular text-ink`}>{span.assignedOn}</td>
      <td className={`${TD} tabular text-ink`}>
        {span.releasedOn ?? <span className="text-ink-muted">—</span>}
      </td>
      <td className={`${TD} tabular text-ink-muted`}>
        {/* An open span shows no length. Measured to today it would grow on every page load, and
            sitting beside the fixed lengths of the closed spans it invites a comparison between a
            running total and a finished one. */}
        {days === null ? <span className="text-ink-subtle">running</span> : formatSpanLength(days)}
      </td>
      <td className={`${TD} text-ink-muted`}>
        {span.reason ?? <span className="text-ink-subtle italic">No reason recorded</span>}
      </td>
    </tr>
  )
}

export function AssignmentHistoryTable({
  timeline,
  today,
}: {
  timeline: readonly AssignmentTimelineEntry[]
  today: string
}) {
  return (
    <div className="mt-4 overflow-x-auto rounded-md border border-hairline bg-surface">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Every crew that has held this machine, oldest first, with the periods it was assigned to
          nobody.
        </caption>
        <thead className="border-b border-hairline bg-sunken">
          <tr>
            <th scope="col" className={TH}>
              Crew
            </th>
            <th scope="col" className={TH}>
              From
            </th>
            <th scope="col" className={TH}>
              To
            </th>
            <th scope="col" className={TH}>
              How long
            </th>
            <th scope="col" className={TH}>
              Why it moved
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {timeline.map((entry) =>
            entry.kind === 'span' ? (
              <SpanRow key={entry.span.id} entry={entry} />
            ) : (
              // Keyed on the gap's own start date, which is unique within a machine's timeline
              // because it is derived from the preceding span's release date. Never an array index.
              <GapRow key={`gap-${entry.gap.from}`} entry={entry} />
            ),
          )}
        </tbody>
      </table>
      <p className="border-t border-hairline px-3 py-2 text-xs text-ink-subtle">
        Oldest first, because the reader’s question is what changed and when. Both dates are
        inclusive — a machine handed over on the 14th worked the 14th for the new crew. “Still” means
        as of {today}.
      </p>
    </div>
  )
}

/** The one-line answer above the table, so the current state is readable without scanning. */
export function AssignmentSummary({
  openCrewName,
  isCarrier,
}: {
  openCrewName: string | null
  isCarrier: boolean
}) {
  return (
    <p className="mt-4 flex flex-wrap items-center gap-2 text-sm text-ink">
      {openCrewName === null ? (
        <>
          <Badge tone="idle">Not assigned</Badge>
          <span className="text-ink-muted">
            {isCarrier
              ? 'No crew has this truck or trailer. A carrier normally stays with one crew all year, so this is worth a look.'
              : 'Nobody has this machine right now. That is a real state — in August the plows are off the trucks and on a stand in the shop.'}
          </span>
        </>
      ) : (
        <>
          <Badge tone="complete">{openCrewName}</Badge>
          <ArrowRight aria-hidden="true" className="size-4 text-ink-subtle" />
          <span className="text-ink-muted">has this machine now.</span>
        </>
      )}
    </p>
  )
}
