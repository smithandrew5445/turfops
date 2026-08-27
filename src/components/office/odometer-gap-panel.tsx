import { CircleCheck, Gauge } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { OdometerGapReport, OdometerGapRow } from './odometer-gap-view-model'

// THE ODOMETER GAP REPORT (TURF-060) — "which trucks have no reading for yesterday".
//
// A SERVER COMPONENT with no client bundle. Nothing here is interactive: it is a read of yesterday's
// state, and every correction happens on a different screen. Making it a client island would ship
// JavaScript to render a list that never changes after paint.
//
// WHY THIS REPORTS ABSENCE RATHER THAN LISTING READINGS. Mileage is an IRS deduction, and the failure
// mode of a tax record is not a wrong number — it is an absent one nobody noticed until April. A
// screen showing the readings you HAVE looks complete precisely when it is not, because the truck
// nobody logged simply is not on it.
//
// COLOUR IS NEVER THE ONLY CARRIER OF MEANING (docs/standards.md § Accessibility). Both problem kinds
// carry a worded badge and distinct copy, so a greyscale print or a colour-blind reader loses a
// scanning shortcut and no information.

/**
 * The two kinds are DIFFERENT WORK, and the copy says which, because "there is a problem with Truck 2"
 * is not actionable and "nobody wrote down Truck 2's mileage yesterday — ask before it is forgotten"
 * is.
 *
 * `missing` is urgent and decays fast: somebody has to remember what the dash said.
 * `discontinuity` is not urgent and does not decay: the number is written down and wrong, and it stays
 * wrong until someone edits it.
 */
const KIND_COPY: Record<OdometerGapRow['kind'], { label: string; tone: 'skipped' | 'idle' }> = {
  // `skipped` is this design system's amber — the same "needs your attention" treatment the route list
  // and the unsent-work notice use, so a thing needing action looks the same everywhere in the app.
  missing: { label: 'No reading', tone: 'skipped' },
  // `idle` (neutral), NOT amber and deliberately not `danger`. A transposed digit is a real problem but
  // a quiet one: the number is written down and correctable at leisure. Giving it the same visual
  // weight as a lost record would flatten the distinction the two kinds exist to draw.
  discontinuity: { label: 'Check the number', tone: 'idle' },
}

export function OdometerGapPanel({ report }: { report: OdometerGapReport }) {
  // NOTHING AT ALL WHEN THERE ARE NO ODOMETER-BEARING MACHINES. An empty "0 of 0 logged" panel on an
  // operation with no trucks is chrome reporting on nothing.
  if (report.machineCount === 0) return null

  const loggedCount = report.machineCount - report.rows.filter((row) => row.kind === 'missing').length

  return (
    <section
      aria-labelledby="odometer-gaps-heading"
      className="rounded-lg border border-hairline bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="odometer-gaps-heading"
          className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
        >
          <Gauge aria-hidden="true" className="size-5" />
          Mileage for {formatDay(report.logDate)}
        </h2>

        {/* THE DENOMINATOR, ALWAYS. A bare list of problems gives no sense of scale — "2 trucks
            missing" reads very differently on a fleet of 3 than on a fleet of 30, and the office needs
            to know which situation it is looking at before deciding whether to chase anyone. */}
        <p className="text-sm text-ink-muted">
          <span className="tabular font-semibold text-ink">
            {loggedCount} of {report.machineCount}
          </span>{' '}
          logged
        </p>
      </div>

      {report.rows.length === 0 ? (
        // A CLEAN DAY SAYS SO, briefly. This is the one place a reassuring line is worth its space:
        // the whole point of the panel is answering "is yesterday's mileage trustworthy", and silence
        // would leave that question open — the office would have to remember that empty means good.
        <p className="mt-3 flex items-center gap-2 text-sm text-complete-ink">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
          Every truck has a reading.
        </p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-hairline">
            {report.rows.map((row) => (
              <GapRow key={`${row.equipmentId}-${row.kind}`} row={row} />
            ))}
          </ul>

          {/* WHY THIS MATTERS, ONCE, at the bottom rather than per row. The office knows what mileage
              is for; what is easy to forget is that a missing reading is unrecoverable after a day or
              two, which is the reason to act now rather than at month end. */}
          <p className="mt-3 text-xs text-ink-subtle">
            Mileage is the vehicle deduction, so a missing day is money. Ask while someone still
            remembers — a reading nobody can recall is gone.
          </p>
        </>
      )}
    </section>
  )
}

function GapRow({ row }: { row: OdometerGapRow }) {
  const copy = KIND_COPY[row.kind]

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">
          {row.label}
          {/* THE DERIVED CREW — who to ask, which is the only reason this column exists. Derived from
              `crew_equipment_assignments` for the day rather than stored on the log row (ADR-0014), so
              a borrowed truck attributes to whoever actually had it.

              NULL IS SHOWN, NOT HIDDEN, and the wording is careful. Truck 2 in the seed has no open
              assignment — a realistic backup truck — and "no crew assigned" is the honest answer.
              Omitting the machine would be worse: a report of omissions that omits. Saying nothing at
              all would read as an unrendered field. */}
          {row.crewName === null ? (
            <span className="ml-2 text-sm font-normal text-ink-subtle">no crew assigned</span>
          ) : (
            <span className="ml-2 text-sm font-normal text-ink-muted">{row.crewName}</span>
          )}
        </p>

        {row.kind === 'discontinuity' ? (
          // BOTH NUMBERS, so the office can see the disagreement without opening another screen. An
          // odometer cannot run backwards, so this is a transposed digit and the two figures beside
          // each other usually make it obvious which.
          <p className="tabular mt-0.5 text-sm text-ink-muted">
            Starts at {row.startMiles?.toLocaleString()} but the last reading was{' '}
            {row.previousEndMiles?.toLocaleString()}.
          </p>
        ) : (
          <p className="mt-0.5 text-sm text-ink-muted">
            {row.previousEndMiles === null
              ? // NO HISTORY AT ALL — a machine nobody has ever logged. Distinguished from "missed a
                // day" because the fix is different: this one needs a first reading, not a reminder.
                'Never logged.'
              : `Last reading ${row.previousEndMiles.toLocaleString()}.`}
          </p>
        )}
      </div>

      <Badge tone={copy.tone}>{copy.label}</Badge>
    </li>
  )
}

/**
 * 'YYYY-MM-DD' as a short human date.
 *
 * Parsed as UTC and formatted in UTC. NOT `new Date(logDate)` then local formatting: a calendar date
 * has no timezone, and letting the runtime apply one renders "Aug 26" as "Aug 25" for any viewer west
 * of UTC — which on a report ABOUT a specific day would silently mislabel the whole panel
 * (docs/standards.md § Money and time).
 */
function formatDay(logDate: string): string {
  return new Date(`${logDate}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}
