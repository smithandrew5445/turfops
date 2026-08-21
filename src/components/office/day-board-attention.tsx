import Link from 'next/link'
import { Ban, FileWarning, UserRoundX } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'
import { formatMicros } from '@/lib/money'
import type { BoardStop, UnbilledQueue } from './day-board-view-model'

// NEEDS ATTENTION — the top of the office landing page, and the reason the page is not a grid of
// stat cards.
//
// The office question at 6am is "is the day on track, and does anything need me". The second half
// is a WORKLIST, not a metric: three specific things, each naming the row it is about and linking
// to where it is fixed. A number in a box ("2 exceptions") answers neither half, because the
// owner's next action is always about a particular address.
//
// EVERY ITEM HERE IS COMPUTED FROM A REAL ROW. Nothing is a placeholder, and the section renders
// nothing at all when the three lists are empty — a "0 issues" card is visual noise that trains
// an owner to stop reading the region where the real ones will appear.
//
// Server Components throughout: this is read-only summary and every action is a link.

/**
 * The held-account block.
 *
 * THE OFFICE HALF of the field hold `service-hold-notice.tsx` renders. The crew screen states one
 * imperative thing and refuses to elaborate, because the arrears are not theirs and an amount on a
 * tablet is a liability. This is the one place the ACCOUNT problem belongs, because the office is
 * the only party who can clear it — so it names the customer, links to the account's property, and
 * says what the crew was told.
 *
 * NO AMOUNT OWED. There is no arrears figure in the database today (it is a Slice 6 roll-up), and
 * a plausible-looking one on the screen an owner makes collection calls from is worse than none.
 *
 * `danger` tone, matching the field block, so a hold looks like the same fact in both places.
 * Never colour alone: a `Ban` glyph, the word "hold" in the copy, and a real heading.
 */
export function HeldAccountsPanel({ stops }: { stops: readonly BoardStop[] }) {
  if (stops.length === 0) return null

  return (
    // `aria-labelledby` makes this a named landmark, so a screen-reader user can jump to "On hold"
    // directly. `Panel` renders a <section>, which is only exposed as a region when it has an
    // accessible name — an unnamed section is announced as nothing at all.
    <Panel aria-labelledby="held-accounts-heading" className="border-danger/40 bg-danger-soft">
      <PanelHeader
        titleId="held-accounts-heading"
        // A STRING, not a decorated element. `PanelHeader` spreads `React.ComponentProps<'div'>`,
        // whose DOM `title` is `string`, so the intersection makes anything richer a type error.
        // That is a real constraint of a shared primitive I do not own — and the glyph is not lost:
        // every row below carries one, and the heading says "hold" in words, which is what a screen
        // reader needs anyway.
        title="On hold — do not work"
        className="border-danger/30 text-danger-ink"
        action={
          <span className="flex items-center gap-2">
            <Badge tone="danger" size="sm">
              {stops.length} {stops.length === 1 ? 'stop' : 'stops'}
            </Badge>
            {/* The glyph the field block uses, so a hold reads as the same fact in both places. In
                `action` rather than beside the heading because `title` is typed `string`. */}
            <Ban aria-hidden="true" className="size-4 text-danger-ink" />
          </span>
        }
      />
      <PanelBody className="py-0">
        <ul aria-labelledby="held-accounts-heading" className="divide-y divide-danger/20">
          {stops.map((stop) => (
            <li key={stop.visitId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5">
              <Link
                href={`/properties/${stop.propertyId}`}
                className="font-medium text-ink underline decoration-danger/40 underline-offset-2 hover:decoration-danger"
              >
                {stop.addressLine1}
              </Link>
              <span className="text-sm text-ink-muted">{stop.customerName}</span>
              <span className="ml-auto flex items-center gap-2 text-xs text-ink-muted">
                {/* The stop's own state matters: still scheduled means the crew will reach it and
                    skip it. Already complete means the hold landed AFTER the work, which is a
                    billing decision rather than a dispatch one. */}
                {stop.status === 'complete' ? 'Worked before the hold' : 'Crew told to skip'}
                <span aria-hidden="true">·</span>
                {stop.assignedCrewLabel ?? 'Unassigned'}
              </span>
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  )
}

/**
 * Stops with nobody booked on them.
 *
 * A separate panel from the crew columns because that is exactly where it would be invisible: a
 * board grouped by crew has no column for "no crew". At 6am this is the most actionable list on
 * the page.
 */
export function UnassignedStopsPanel({ stops }: { stops: readonly BoardStop[] }) {
  if (stops.length === 0) return null

  return (
    <Panel aria-labelledby="unassigned-heading">
      <PanelHeader
        titleId="unassigned-heading"
        title="No crew assigned"
        action={
          <span className="flex items-center gap-2">
            <Badge tone="skipped" size="sm">
              {stops.length} {stops.length === 1 ? 'stop' : 'stops'}
            </Badge>
            <UserRoundX aria-hidden="true" className="size-4 text-skipped-ink" />
          </span>
        }
      />
      <PanelBody className="py-0">
        <ul aria-labelledby="unassigned-heading" className="divide-y divide-hairline">
          {stops.map((stop) => (
            <li key={stop.visitId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5">
              <Link href={`/properties/${stop.propertyId}`} className="font-medium text-ink hover:underline">
                {stop.addressLine1}
              </Link>
              <span className="text-sm text-ink-muted">
                {stop.serviceLabel} · {stop.customerName}
              </span>
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  )
}

/**
 * The uninvoiced queue — work finished and not yet billed.
 *
 * The one figure on this page that is money the business has EARNED AND NOT ASKED FOR, which is
 * why it earns a place beside the day's route. It is a whole-queue figure, not today's: the point
 * is the backlog, and the oldest entry is what says how far behind billing has fallen.
 *
 * `formatMicros`, not `formatRate` — this is an AMOUNT, so it renders at exactly two decimals.
 * `formatRate` is the sub-cent path for per-unit rates and would render a queue total as
 * "$9,313" or worse, "$29.5295" on a figure an owner reads aloud to an accountant.
 *
 * THE MISSING-PRICE COUNT IS SHOWN BESIDE THE TOTAL, not folded into it. Some completed visits
 * have no `revenue_micros`, so the total is an understatement — and a total presented as complete
 * while its own rows are missing prices is a wrong number wearing a right number's clothes.
 */
export function UnbilledQueuePanel({ unbilled }: { unbilled: UnbilledQueue }) {
  const { visitCount, totalMicros, oldestLabel, missingRevenueCount } = unbilled

  return (
    <Panel aria-labelledby="unbilled-heading">
      <PanelHeader
        titleId="unbilled-heading"
        title="Ready to invoice"
        action={<FileWarning aria-hidden="true" className="size-4 text-ink-subtle" />}
      />
      <PanelBody>
        {visitCount === 0 ? (
          // The GOOD empty state, and a genuinely reachable one — every completed visit invoiced.
          // Stated as an achievement rather than as an absence, and it needs no action, so it is
          // a sentence rather than an EmptyState (which requires the action that fills it).
          <p className="text-sm text-ink-muted">
            Every completed visit is on an invoice. Nothing is waiting to be billed.
          </p>
        ) : (
          <>
            <p className="flex flex-wrap items-baseline gap-x-3">
              {totalMicros === undefined ? null : (
                <span className="tabular font-display text-2xl font-bold text-ink">
                  {formatMicros(totalMicros)}
                </span>
              )}
              <span className="tabular text-sm text-ink-muted">
                {visitCount} completed {visitCount === 1 ? 'visit' : 'visits'}
              </span>
            </p>
            {oldestLabel === null ? null : (
              <p className="mt-1.5 text-sm text-ink-muted">
                Oldest unbilled: <span className="text-ink">{oldestLabel}</span>
              </p>
            )}
            {missingRevenueCount > 0 ? (
              // Not a warning colour: this is a data-entry gap, routine and closable, and spending
              // the amber ramp on it would compete with the skip/attention meanings it already
              // carries elsewhere on this page.
              <p className="mt-2 border-t border-hairline pt-2 text-xs text-ink-muted">
                {missingRevenueCount} of these {missingRevenueCount === 1 ? 'has' : 'have'} no price
                recorded, so the total above is an understatement.
              </p>
            ) : null}
          </>
        )}
      </PanelBody>
    </Panel>
  )
}
