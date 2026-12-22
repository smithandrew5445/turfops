import Link from 'next/link'

import {
  EQUIPMENT_CATEGORY_GROUPS,
  groupSlug,
  type EquipmentList,
  type EquipmentListFilters as Filters,
} from './equipment-list-view-model'

// THE FLEET FILTER BAR — links, not a form, so it is a Server Component with no client bundle.
//
// Every control is an <a> to the same route with different search params, matching /properties.
// That means the browser's back button undoes a filter, a filtered view is a shareable URL
// ("here's what's in the shop"), and the whole thing works with JS disabled. A `<select onChange>`
// would need 'use client' and a router push to buy nothing.
//
// TWO AXES, LABELLED SEPARATELY, because they are two questions an operator asks at different
// moments. `Status` is the lifecycle — "what's in the shop", "what did we sell". `Kind` is the
// category group — "show me the snow gear" in November. Merging them into one row of chips would
// make "Snow" and "Sold" look like alternatives to each other, which they are not.

const STATUS_OPTIONS = [
  // `fleet` first and it is the default: active + in_repair, i.e. what the business currently
  // runs. See the long note in src/db/queries/equipment-list.ts for why in_repair is inside the
  // default rather than beside it.
  { value: 'fleet', label: 'In the fleet' },
  { value: 'in_repair', label: 'In the shop' },
  { value: 'sold', label: 'Sold' },
  { value: 'retired', label: 'Retired' },
  { value: 'all', label: 'Everything' },
] as const

/**
 * A link to this same list with one filter changed.
 *
 * Defaults are OMITTED from the query string, so the unfiltered list has a clean URL and the
 * "clear filters" link is just the bare route. Built from the filters the QUERY reported rather
 * than from the raw URL, so a rejected param cannot leave the controls disagreeing with the rows.
 */
export function equipmentListHref(filters: Filters, overrides: Partial<Filters> = {}): string {
  const next = { ...filters, ...overrides }
  const params = new URLSearchParams()
  if (next.status !== 'fleet') params.set('status', next.status)
  if (next.group !== null) params.set('group', next.group)
  if (next.sort !== 'category') params.set('sort', next.sort)
  if (next.dir !== 'asc') params.set('dir', next.dir)
  const query = params.toString()
  return query === '' ? '/equipment' : `/equipment?${query}`
}

const CHIP_BASE =
  'inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors'
const CHIP_OFF =
  'border-hairline-strong bg-surface text-ink-muted hover:border-primary hover:text-primary'
const CHIP_ON = 'border-primary bg-primary text-primary-ink'

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    // A real fieldset-equivalent grouping: the group name is announced with each option, so a
    // screen-reader user hears "Status: Sold" rather than an orphaned "Sold".
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="font-display text-xs font-semibold tracking-wide text-ink-subtle uppercase">
        {label}
      </span>
      {children}
    </div>
  )
}

/** The count beside a status chip, or undefined where a count would mislead. */
function statusCount(
  value: (typeof STATUS_OPTIONS)[number]['value'],
  counts: EquipmentList['counts'],
): number {
  if (value === 'fleet') return counts.active + counts.inRepair
  if (value === 'in_repair') return counts.inRepair
  if (value === 'sold') return counts.sold
  if (value === 'retired') return counts.retired
  return counts.fleetTotal
}

export function EquipmentListFilters({
  filters,
  counts,
}: {
  filters: Filters
  counts: EquipmentList['counts']
}) {
  const isFiltered = filters.status !== 'fleet' || filters.group !== null

  return (
    <div className="mt-4 flex flex-col gap-2.5 rounded-md border border-hairline bg-surface px-4 py-3">
      <FilterGroup label="Status">
        {STATUS_OPTIONS.map((option) => {
          const selected = filters.status === option.value
          return (
            <Link
              key={option.value}
              href={equipmentListHref(filters, { status: option.value })}
              // `page` rather than `true`: this is the current filter state within a listing,
              // which is what aria-current="page" is for on a same-route link set.
              aria-current={selected ? 'page' : undefined}
              className={`${CHIP_BASE} ${selected ? CHIP_ON : CHIP_OFF}`}
            >
              {option.label}
              <span className="tabular font-normal">{statusCount(option.value, counts)}</span>
            </Link>
          )
        })}
      </FilterGroup>

      {/* THE SAME FIVE GROUPS AS THE CATEGORY PICKER, and deliberately so. The operator learns
          one grouping and it holds on both the filter bar and the form — a filter taxonomy that
          disagreed with the picker's optgroups would teach two conflicting mental models of the
          same 21 values. */}
      <FilterGroup label="Kind">
        <Link
          href={equipmentListHref(filters, { group: null })}
          aria-current={filters.group === null ? 'page' : undefined}
          className={`${CHIP_BASE} ${filters.group === null ? CHIP_ON : CHIP_OFF}`}
        >
          All kinds
        </Link>
        {EQUIPMENT_CATEGORY_GROUPS.map((group) => {
          const slug = groupSlug(group.label)
          const selected = filters.group === slug
          return (
            <Link
              key={slug}
              // Clicking the active chip clears it, so the control is a toggle rather than a
              // one-way trip that needs the operator to find "Clear filters".
              href={equipmentListHref(filters, { group: selected ? null : slug })}
              aria-current={selected ? 'page' : undefined}
              className={`${CHIP_BASE} ${selected ? CHIP_ON : CHIP_OFF}`}
            >
              {group.label}
            </Link>
          )
        })}
      </FilterGroup>

      {isFiltered ? (
        <p className="text-xs text-ink-subtle">
          <Link
            href="/equipment"
            className="font-medium text-primary underline decoration-primary/40 underline-offset-2"
          >
            Clear filters
          </Link>
        </p>
      ) : null}
    </div>
  )
}
