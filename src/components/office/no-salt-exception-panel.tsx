import Link from 'next/link'
import { Snowflake } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { NoSaltReasonForm } from './no-salt-reason-form'
import {
  unexplainedCount,
  type NoSaltAlternative,
  type NoSaltException,
  type NoSaltExceptionReport,
} from './no-salt-exception-view-model'

// THE NO-SALT EXCEPTION WORKLIST (TURF-028 (d)) — "we spread something that melts where we were told
// not to, and here is whether anybody said why".
//
// A SERVER COMPONENT except for one island. The row's remedy IS a phone call — but the answer to that
// call has to land somewhere, so an unexplained row carries a collapsed reason field
// (`NoSaltReasonForm`). Without it every unexplained row was permanently unclearable, since
// `completeVisit` was the column's only writer and `complete` is a terminal status. An explained row is
// pure read: nothing here can erase a reason once one exists.
//
// WHY IT LISTS BOTH EXPLAINED AND UNEXPLAINED, and the explained ones are not clutter. One salt
// application on a no-salt property across a season is a judgement call — freezing rain on a walk to a
// front door is also a liability. Five is a crew ignoring the flag. Only the pattern answers that
// question, and a list showing only the unexplained rows cannot show a pattern.
//
// COLOUR IS NEVER THE ONLY CARRIER OF MEANING (docs/standards.md § Accessibility): each row carries a
// worded badge and distinct copy, so a greyscale print or a colour-blind reader loses a scanning
// shortcut and no information.

export function NoSaltExceptionPanel({ report }: { report: NoSaltExceptionReport }) {
  // NOTHING AT ALL when the operation has no no-salt properties. An empty panel about a restriction
  // nobody has is chrome reporting on nothing — the same rule the odometer panel applies to a fleet
  // with no odometers.
  if (report.noSaltPropertyCount === 0) return null

  const needsAnswer = unexplainedCount(report.rows)

  return (
    <section
      aria-labelledby="no-salt-exceptions-heading"
      className="rounded-lg border border-hairline bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="no-salt-exceptions-heading"
          className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
        >
          <Snowflake aria-hidden="true" className="size-5" />
          No-salt exceptions
        </h2>

        {/* THE DENOMINATOR, ALWAYS. "2 applications to explain" reads very differently against one
            no-salt property than against thirty, and the office needs to know which situation it is
            looking at before deciding whether to chase anyone. */}
        <p className="text-sm text-ink-muted">
          across{' '}
          <span className="tabular font-semibold text-ink">
            {report.noSaltPropertyCount}{' '}
            {report.noSaltPropertyCount === 1 ? 'property' : 'properties'}
          </span>{' '}
          that refuse salt
        </p>
      </div>

      {report.rows.length === 0 ? (
        // A CLEAN RECORD SAYS SO, briefly. This is one of the few places a reassuring line earns its
        // space: the question the panel answers is "did we salt somewhere we were told not to", and
        // silence would leave it open — the office would have to remember that empty means good.
        <p className="mt-3 text-sm text-complete-ink">
          Nothing that melts has gone down on a property that refused it.
        </p>
      ) : (
        <>
          {needsAnswer > 0 ? (
            <p className="mt-3 text-sm font-semibold text-danger-ink">
              {needsAnswer === 1
                ? '1 application has no reason recorded.'
                : `${needsAnswer} applications have no reason recorded.`}
            </p>
          ) : null}

          <ul className="mt-3 divide-y divide-hairline">
            {report.rows.map((row) => (
              <ExceptionRow key={row.visitId} row={row} />
            ))}
          </ul>

          {/* WHY IT MATTERS, once, at the bottom rather than per row. What is easy to forget is not
              that salt kills beds — it is that the reason DECAYS. A crew asked today about last night
              remembers; a crew asked in April about January does not, and by then the customer has
              already called. Same argument as the odometer panel's footer, for the same reason. */}
          <p className="mt-3 max-w-prose text-xs text-ink-subtle">
            Ask while the crew still remembers. A reason nobody can recall is gone, and this is the
            conversation that decides whether a replanted bed is our bill or theirs.
          </p>
        </>
      )}
    </section>
  )
}

function ExceptionRow({ row }: { row: NoSaltException }) {
  const explained = row.exceptionReason !== null

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          {/* THE ADDRESS IS THE LINK, not the row — a row-sized target would swallow the text beside
              it, and "open in new tab" on a div does not work. */}
          <Link
            href={`/properties/${row.propertyId}`}
            className="font-semibold text-ink hover:underline"
          >
            {row.addressLine1}
          </Link>
          <span className="text-ink-muted">{row.customerName}</span>
          <span className="tabular text-ink-subtle">{formatDay(row.scheduledDate)}</span>
        </p>

        {/* WHAT WENT DOWN, VERBATIM. Not a re-derived summary: the office is deciding whether this was
            defensible, and the crew's own words are the evidence. */}
        <p className="mt-0.5 text-sm text-ink-muted">{row.materialsUsed}</p>

        <p className="mt-0.5 text-sm">
          {explained ? (
            // THE REASON, QUOTED. Rendered as the crew's statement rather than paraphrased, because
            // this is the line that gets read back during a customer conversation.
            <span className="text-ink">“{row.exceptionReason}”</span>
          ) : (
            <span className="text-danger-ink">
              No reason recorded.{' '}
              {row.crewName === null
                ? 'No crew on this visit — check who worked it.'
                : `Ask ${row.crewName}.`}{' '}
              This property takes {PERMITTED_COPY[row.permitted]}.
            </span>
          )}
        </p>

        {/* ONLY WHERE THERE IS NOTHING RECORDED. An explained row shows no form, because overwriting a
            reason from a list is how a liability record quietly becomes the version that reads best
            later. Correcting a wrong one is a deliberate act, not a control sitting under every row. */}
        {explained ? null : <NoSaltReasonForm visitId={row.visitId} crewName={row.crewName} />}
      </div>

      {/* `danger` for unexplained and `idle` for explained, NOT amber for both. The two are different
          work: one needs a phone call today, the other is a record to read when the customer rings.
          Giving them the same weight would flatten exactly the distinction the list exists to draw. */}
      <Badge tone={explained ? 'idle' : 'danger'}>{explained ? 'Explained' : 'Needs a reason'}</Badge>
    </li>
  )
}

/**
 * What the property permits, as a sentence fragment completing "This property takes ___".
 *
 * KEYED ON THE ENUM so a fifth member fails the type check here rather than silently rendering the
 * `none` copy — which would tell the office "nothing that melts" about a property that permits
 * something, on the screen where they are about to phone a customer.
 */
const PERMITTED_COPY: Record<NoSaltAlternative, string> = {
  none: 'traction material only — nothing that melts',
  sand_or_grit_ok: 'sand or grit',
  pet_safe_deicer_ok: 'pet-safe de-icer',
  customer_supplies_own: 'only the product the customer leaves on site',
}

/**
 * 'YYYY-MM-DD' as a short human date.
 *
 * Parsed and formatted in UTC. NOT `new Date(value)` then local formatting: a calendar date has no
 * timezone, and letting the runtime apply one renders "Jan 13" as "Jan 12" for any viewer west of UTC
 * (docs/standards.md § Money and time).
 */
function formatDay(scheduledDate: string): string {
  return new Date(`${scheduledDate}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}
