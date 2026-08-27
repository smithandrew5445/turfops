import { LockKeyhole, Wrench } from 'lucide-react'
import type { Metadata } from 'next'

import { EquipmentListFilters } from '@/components/office/equipment-list-filters'
import { OdometerGapPanel } from '@/components/office/odometer-gap-panel'
import {
  EquipmentListSummary,
  EquipmentListTable,
} from '@/components/office/equipment-list-table'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getEquipmentList, parseEquipmentListFilters } from '@/db/queries/equipment-list'
import { getOpenAssignments } from '@/db/queries/crew-assignments'
import { getOdometerGapReport } from '@/db/queries/odometer-gaps'

// THE FLEET LIST (Slice 2, TURF-032) — the first screen in the app that reads the equipment
// tables at all. Before this, `equipment` and `crew_equipment_assignments` were written once by
// the seed and read by nothing, so the right-sizing payoff was reachable only by hand-typed SQL.
//
// A Server Component end to end with no client bundle: every filter and every sort is a link to
// this same route with different search params. That makes a filtered view shareable ("here's
// what's in the shop"), makes the back button undo a filter, and works with JS off.
//
// `searchParams` is a PROMISE in Next 16 and must be awaited (node_modules/next/dist/docs/
// 01-app/03-api-reference/03-file-conventions/page.md) — synchronous access is gone.

export const metadata: Metadata = {
  // Static, and deliberately says nothing about the data: a <title> is not access-controlled by
  // the page body, so counting machines in it would leak past the guard below.
  title: `Equipment — ${brand.name}`,
}

export default async function EquipmentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // AUTHORIZE FIRST, on `equipment:read:list` — the permission office holds and crew is forbidden
  // by a module-load invariant (src/lib/auth/roles.ts). This list carries every machine's purchase
  // price, which is exactly what a crew tablet must never hold, and UI-level hiding protects
  // nothing (ADR-0002).
  const auth = await requirePermission('equipment:read:list')

  // ADR-0003: an expected denial is a Result branch, not a throw, so an enclosing try/catch cannot
  // swallow it and fall through to the data path.
  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          // Vague by design (src/lib/auth/errors.ts): a denial naming the required role tells an
          // attacker which role to go phish.
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  // PARSE, DON'T TRUST. A search param is hostile input — hand-typed, bookmarked, or crafted.
  // Nothing from the URL reaches SQL unvalidated: every field is one of a closed set of literals,
  // and the category group is resolved to a known list of enum members rather than interpolated.
  const filters = parseEquipmentListFilters(await searchParams)

  const viewer = { role: auth.data.role }

  const [{ rows, counts, filters: applied }, openAssignments, odometerGaps] = await Promise.all([
    getEquipmentList(viewer, filters),
    // WHO HOLDS EACH MACHINE (TURF-033). One grouped statement for the whole list rather than a
    // lookup per row, and deliberately NOT joined into `getEquipmentList`: the open-row predicate
    // (`released_on is null`) is the same one the history screen reads, and keeping it in one query
    // module means the fleet list and the history cannot disagree about who has what.
    getOpenAssignments(viewer),
    // YESTERDAY'S MILEAGE GAPS (TURF-060). Defaults to yesterday inside the query — today's readings
    // are legitimately incomplete until the crews park, so a report defaulting to today would show
    // every truck as missing at 2pm and train the office to ignore it.
    //
    // NOT FILTERED BY THE FLEET FILTERS ABOVE, deliberately. The gaps are a fixed question about all
    // odometer-bearing machines, and narrowing them to whatever category the operator is browsing
    // would silently hide a missing tax record behind an unrelated UI choice.
    getOdometerGapReport(viewer),
  ])

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Equipment</h1>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            Every machine, what state it is in, and what it rides on. An attachment with its own
            price and its own breakdowns is its own row — a plow is not part of the truck.
          </p>
        </div>
        <LinkButton href="/equipment/new" variant="accent" size="lg">
          Add a machine
        </LinkButton>
      </div>

      {/* ABOVE THE FILTERS, AND ABOVE THE TABLE (TURF-060). Mileage gaps are time-sensitive in a way
          nothing else on this screen is — a reading nobody can recall is gone, while the fleet list is
          equally true next week. Putting it below the table would mean it is seen only by someone who
          scrolled past 16 machines, which on the day it matters is nobody.
          It renders nothing when there are no odometer-bearing machines. */}
      <div className="mt-5">
        <OdometerGapPanel report={odometerGaps} />
      </div>

      {/* The filter bar renders from the filters the QUERY reported, not from the raw URL, so a
          rejected param can never leave the controls disagreeing with the rows. */}
      <EquipmentListFilters filters={applied} counts={counts} />

      {rows.length === 0 ? (
        // TWO EMPTY STATES, because they are two different situations and one message would be
        // wrong for both: a filter that matched nothing needs a way back out, and a genuinely
        // empty fleet needs the action that fills it. `fleetTotal` ignores every filter, which is
        // the only figure that can tell them apart — a filtered count is 0 either way.
        counts.fleetTotal === 0 ? (
          <div className="mt-4 rounded-md border border-hairline bg-surface">
            <EmptyState
              icon={<Wrench aria-hidden="true" className="size-8" />}
              title="No equipment yet"
              description="A machine here is anything with its own purchase price and its own breakdowns — a mower, a truck, a plow blade. Add the first one and the right-sizing comparison has something to measure."
              action={
                <LinkButton href="/equipment/new" variant="accent" size="lg">
                  Add the first machine
                </LinkButton>
              }
            />
          </div>
        ) : (
          <div className="mt-4 rounded-md border border-hairline bg-surface">
            <EmptyState
              icon={<Wrench aria-hidden="true" className="size-8" />}
              title="Nothing matches those filters"
              description="No machine in the fleet matches this combination of status and kind."
              action={
                <LinkButton href="/equipment" variant="outline" size="lg">
                  Clear filters
                </LinkButton>
              }
            />
          </div>
        )
      ) : (
        <>
          <EquipmentListSummary rows={rows} counts={counts} />
          <EquipmentListTable
            rows={rows}
            filters={applied}
            openAssignments={openAssignments}
          />
          <p className="mt-3 max-w-prose text-xs text-ink-subtle">
            A machine with no carrier is free-standing, which is a real state and not missing
            information — in August the plows are off the trucks and on a stand in the shop. Sold
            and retired machines stay on the record forever because the assignment history joins to
            them; they are filtered out of this view, not deleted.
          </p>
        </>
      )}
    </>
  )
}
