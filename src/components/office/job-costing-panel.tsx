import { Ruler, TrendingUp } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import {
  MIN_SAMPLE_FOR_RATE,
  fastestAndSlowest,
  type CrewRate,
  type JobCostingReport,
  type MachineRate,
} from './job-costing-view-model'

// THE JOB-COSTING PANEL (Slice 6, increment 1) — the first screen that reads back the record four
// slices spent capturing.
//
// A SERVER COMPONENT with no client bundle. Nothing here is interactive: it is a read of history, and
// there is nothing to filter that a link could not express later.
//
// ORDER IS AN ARGUMENT. Right-sizing leads because it is the DEFENSIBLE number — one crew, one route,
// two decks, so job mix is controlled by construction. The crew figure follows, labelled "by
// assignment", because roadmap.md § "Two cautions on the per-worker metric" is explicit that it
// measures which route somebody was given as much as how fast they worked. Leading with the crew
// number would make the report look like a performance ranking, which is the one thing it must not be.
//
// NO COST PER MACHINE-HOUR ANYWHERE. ADR-0014. The comparison ships on the speed number alone.

export function JobCostingPanel({ report }: { report: JobCostingReport }) {
  // NOTHING WHEN THERE IS NOTHING TO SAY. An empty analysis panel on a fresh database is chrome
  // reporting on chrome — and this screen's whole claim is that it only shows numbers it can support.
  if (report.machines.length === 0 && report.crews.length === 0) {
    return (
      <p className="max-w-prose text-sm text-ink-muted">
        No completed visits carry both revenue and labour hours yet, so there is nothing to cost. The
        figures appear once {MIN_SAMPLE_FOR_RATE} visits are behind a machine.
      </p>
    )
  }

  return (
    <div className="space-y-6">
      <MachineSection machines={report.machines} />
      <CrewSection crews={report.crews} />
      <Population report={report} />
    </div>
  )
}

/**
 * EQUIPMENT RIGHT-SIZING — hours per 1,000 sq ft, grouped by crew.
 *
 * GROUPED BY CREW, not one flat fleet table, because the comparison is only meaningful WITHIN a crew.
 * Crew B mows 0.125 against Crew A's 0.168, and almost none of that gap is the deck: Crew B runs the
 * large commercial properties where a mower spends its time cutting rather than turning. Putting all
 * three rows in one ranked list would invite exactly that false read.
 */
function MachineSection({ machines }: { machines: readonly MachineRate[] }) {
  const crews = [...new Set(machines.map((machine) => machine.crewName))]

  return (
    <section aria-labelledby="right-sizing-heading">
      <h2
        id="right-sizing-heading"
        className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
      >
        <Ruler aria-hidden="true" className="size-5" />
        Equipment right-sizing
      </h2>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Hours per 1,000 sq ft of turf, per machine, per crew. Compared within a crew only — the same
        people on the same route with a different deck is the one comparison that is not really about
        which properties somebody was given.
      </p>

      {crews.length === 0 ? (
        <p className="mt-3 text-sm text-ink-subtle">No completed mowing visits with turf area yet.</p>
      ) : (
        <div className="mt-4 space-y-4">
          {crews.map((crew) => (
            <CrewMachines
              key={crew}
              crew={crew}
              machines={machines.filter((machine) => machine.crewName === crew)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function CrewMachines({ crew, machines }: { crew: string; machines: readonly MachineRate[] }) {
  const pair = fastestAndSlowest(machines)

  return (
    <div className="rounded-lg border border-hairline bg-surface p-4">
      <h3 className="font-display text-sm font-bold tracking-tight text-ink">{crew}</h3>

      <ul className="mt-2 divide-y divide-hairline">
        {machines.map((machine) => (
          <li
            key={machine.equipmentId}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2"
          >
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">{machine.label}</p>
              <p className="tabular mt-0.5 text-sm text-ink-muted">
                {machine.visits} mows · {machine.laborHours.toFixed(1)} hrs ·{' '}
                {Math.round(machine.thousandSqFt).toLocaleString()}k sq ft
              </p>
            </div>

            {machine.hoursPer1000SqFt === null ? (
              // A SUPPRESSED ROW IS STILL LISTED, with its count and no rate. Hiding it would make the
              // fleet look smaller than it is, and "not enough data yet" is a useful answer for an
              // owner deciding where to look next.
              <Badge tone="idle">
                {machine.visits} of {MIN_SAMPLE_FOR_RATE} mows
              </Badge>
            ) : (
              <p className="tabular text-sm font-semibold text-ink">
                {machine.hoursPer1000SqFt.toFixed(3)}
                <span className="ml-1 font-normal text-ink-subtle">hrs / 1k sq ft</span>
              </p>
            )}
          </li>
        ))}
      </ul>

      {pair !== null && pair.faster.equipmentId !== pair.slower.equipmentId && (
        // THE ANSWER TO THE OWNER'S ACTUAL QUESTION, in a sentence, because a table of rates is not an
        // answer. Phrased against the SLOWER machine ("takes 19% longer") rather than as a saving,
        // because the decision in front of them is whether to keep running the small deck.
        <p className="mt-3 border-t border-hairline pt-3 text-sm text-ink">
          The {pair.slower.label} takes{' '}
          <span className="tabular font-semibold">{Math.round(pair.percentDifference)}% longer</span>{' '}
          per 1,000 sq ft than the {pair.faster.label}.
        </p>
      )}
    </div>
  )
}

/**
 * REVENUE PER WORKER-HOUR — second, and labelled "by assignment" in the heading itself rather than in
 * a footnote somebody can scroll past.
 */
function CrewSection({ crews }: { crews: readonly CrewRate[] }) {
  const unquantified = crews.reduce((total, crew) => total + crew.unquantifiedAssists, 0)

  return (
    <section aria-labelledby="crew-rate-heading">
      <h2
        id="crew-rate-heading"
        className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
      >
        <TrendingUp aria-hidden="true" className="size-5" />
        Revenue per worker-hour, by assignment
      </h2>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        This is as much a measure of which route a crew was given as of how fast they worked — an
        8-hour day at $40/hr and a 5-hour day at $100/hr can be the same crew on different work. Read
        it as a question, not a verdict.
      </p>

      <ul className="mt-4 space-y-3">
        {crews.map((crew) => (
          <li key={crew.crewName} className="rounded-lg border border-hairline bg-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="font-display text-sm font-bold tracking-tight text-ink">
                {crew.crewName}
              </h3>
              {crew.revenuePerHour === null ? (
                <Badge tone="idle">
                  {crew.visits} of {MIN_SAMPLE_FOR_RATE} visits
                </Badge>
              ) : (
                <p className="tabular text-sm font-semibold text-ink">
                  {formatDollars(crew.revenuePerHour)}
                  <span className="ml-1 font-normal text-ink-subtle">/ hr</span>
                </p>
              )}
            </div>

            <p className="tabular mt-1 text-sm text-ink-muted">
              {crew.visits} visits · {formatDollars(crew.revenue)} ·{' '}
              {crew.ownHours.toFixed(1)} hrs
              {/* HOURS GIVEN ARE PART OF THE DENOMINATOR AND THE ROW SAYS SO. Getting this wrong is
                  what a review caught: ignoring assists reported Crew A at $56.48/hr when the honest
                  figure is $53.68, because 4.75 hours it worked on another crew's visits were credited
                  to nobody. Showing the addition means the arithmetic is checkable from the screen. */}
              {crew.assistHoursGiven > 0 && ` + ${crew.assistHoursGiven.toFixed(1)} hrs helping others`}
            </p>

            {crew.assistHoursReceived > 0 && (
              // REPORTED, NOT SUBTRACTED. `visits.labor_hours` is `elapsed × crew_size` for the crew
              // that was dispatched, so the helper's hours were never in it and there is nothing to
              // take out. Surfaced because "this crew's number was helped along" is exactly what the
              // per-visit cross-crew rule in CLAUDE.md exists to make visible.
              <p className="tabular mt-1 text-sm text-ink-subtle">
                Received {crew.assistHoursReceived.toFixed(1)} hrs of help from another crew, which is
                not in the figure above — those hours belong to the crew that worked them.
              </p>
            )}
          </li>
        ))}
      </ul>

      {unquantified > 0 && (
        // THE DIRECTION OF THE ERROR, stated. `visit_crew_assists.labor_hours` is nullable on purpose
        // — the office sometimes knows a crew helped but not for how long — so an unquantified assist
        // makes the denominator a lower bound and the rate an upper bound. A figure whose error
        // direction is known is worth more than one presented as exact.
        <p className="mt-3 max-w-prose text-xs text-ink-subtle">
          {unquantified === 1 ? 'One assist was' : `${unquantified} assists were`} recorded without
          hours, so the hours above are a floor and these rates are a ceiling.
        </p>
      )}
    </section>
  )
}

/**
 * THE POPULATION, shown rather than kept internal.
 *
 * A reader who knows the figures rest on 51 of 53 completed visits can judge the report. One who does
 * not has to assume it covers everything, and that assumption is what makes a small-n dashboard
 * misleading rather than merely limited.
 */
function Population({ report }: { report: JobCostingReport }) {
  return (
    <p className="tabular max-w-prose border-t border-hairline pt-4 text-xs text-ink-subtle">
      Drawn from {report.costableVisits} completed{' '}
      {report.costableVisits === 1 ? 'visit' : 'visits'} carrying both revenue and hours.
      {report.incompleteVisits > 0 &&
        ` ${report.incompleteVisits} completed ${
          report.incompleteVisits === 1 ? 'visit is' : 'visits are'
        } missing one of the two and are excluded — not zeroed.`}
    </p>
  )
}

/**
 * Dollars, whole, from a DERIVED rate.
 *
 * Cents are dropped deliberately: this number is a quotient of a money sum by an hours sum, and
 * rendering it to the penny would claim a precision neither input has (docs/standards.md § Money and
 * time — no stored or shown figure more precise than its inputs). Nothing here is ever re-stored.
 */
function formatDollars(amount: number): string {
  return amount.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  })
}
