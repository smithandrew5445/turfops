import Link from 'next/link'
import {
  CREW_SWATCH,
  type PropertyList,
  type PropertyListFilters as Filters,
} from './property-list-view-model'

// THE FILTER BAR — links, not a form, so it is a Server Component with no client bundle.
//
// Every control is an <a> to the same route with different search params. That means the
// browser's back button undoes a filter, a filtered view is a shareable URL, and the whole
// thing works with JS disabled. A `<select onChange>` would need 'use client' and a router
// push to buy nothing.
//
// TWO STATUS AXES, TWO GROUPS, LABELLED AS SUCH. `Account` is the customer's standing;
// `Service` is whether we still work the address. Presenting them as one control would answer
// neither question — see the long note in src/db/queries/properties-list.ts.

const ACCOUNT_OPTIONS = [
  { value: 'all', label: 'All accounts' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'inactive', label: 'Inactive' },
] as const

const SERVICE_OPTIONS = [
  { value: 'active', label: 'Serviced' },
  { value: 'inactive', label: 'Archived' },
  { value: 'all', label: 'Both' },
] as const

/**
 * A link to this same list with one filter changed.
 *
 * Defaults are OMITTED from the query string, so the unfiltered list has a clean URL and the
 * "clear filters" link is just the bare route. Built from the filters the QUERY reported rather
 * than from the raw URL, so a rejected param cannot leave the controls disagreeing with the
 * rows.
 */
export function propertyListHref(filters: Filters, overrides: Partial<Filters> = {}): string {
  const next = { ...filters, ...overrides }
  const params = new URLSearchParams()
  if (next.account !== 'all') params.set('account', next.account)
  if (next.service !== 'active') params.set('service', next.service)
  if (next.crew !== null) params.set('crew', next.crew)
  if (next.sort !== 'address') params.set('sort', next.sort)
  if (next.dir !== 'asc') params.set('dir', next.dir)
  const query = params.toString()
  return query === '' ? '/properties' : `/properties?${query}`
}

const CHIP_BASE =
  'inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors'
const CHIP_OFF = 'border-hairline-strong bg-surface text-ink-muted hover:border-primary hover:text-primary'
const CHIP_ON = 'border-primary bg-primary text-primary-ink'

function FilterGroup({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    // A real fieldset-equivalent grouping: the group name is announced with each option, so a
    // screen-reader user hears "Account: Suspended" rather than an orphaned "Suspended".
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="font-display text-xs font-semibold tracking-wide text-ink-subtle uppercase">
        {label}
      </span>
      {children}
    </div>
  )
}

export function PropertyListFilters({
  filters,
  counts,
  crews,
}: {
  filters: Filters
  counts: PropertyList['counts']
  crews: PropertyList['crews']
}) {
  const isFiltered =
    filters.account !== 'all' || filters.service !== 'active' || filters.crew !== null

  return (
    <div className="mt-4 flex flex-col gap-2.5 rounded-md border border-hairline bg-surface px-4 py-3">
      <FilterGroup label="Account">
        {ACCOUNT_OPTIONS.map((option) => {
          const selected = filters.account === option.value
          const n = option.value === 'all' ? counts.total : counts[option.value]
          return (
            <Link
              key={option.value}
              href={propertyListHref(filters, { account: option.value })}
              // `page` rather than `true`: this is the current filter state within a listing,
              // which is what aria-current="page" is for on a same-route link set.
              aria-current={selected ? 'page' : undefined}
              className={`${CHIP_BASE} ${selected ? CHIP_ON : CHIP_OFF}`}
            >
              {option.label}
              <span className="tabular font-normal">{n}</span>
            </Link>
          )
        })}
      </FilterGroup>

      <FilterGroup label="Service">
        {SERVICE_OPTIONS.map((option) => {
          const selected = filters.service === option.value
          return (
            <Link
              key={option.value}
              href={propertyListHref(filters, { service: option.value })}
              aria-current={selected ? 'page' : undefined}
              className={`${CHIP_BASE} ${selected ? CHIP_ON : CHIP_OFF}`}
            >
              {option.label}
            </Link>
          )
        })}
      </FilterGroup>

      {crews.length > 0 ? (
        <FilterGroup label="Crew">
          <Link
            href={propertyListHref(filters, { crew: null })}
            aria-current={filters.crew === null ? 'page' : undefined}
            className={`${CHIP_BASE} ${filters.crew === null ? CHIP_ON : CHIP_OFF}`}
          >
            All crews
          </Link>
          {crews.map((crew) => {
            const selected = filters.crew?.toLowerCase() === crew.name.toLowerCase()
            return (
              <Link
                key={crew.name}
                href={propertyListHref(filters, { crew: selected ? null : crew.name })}
                aria-current={selected ? 'page' : undefined}
                className={`${CHIP_BASE} ${selected ? CHIP_ON : CHIP_OFF}`}
              >
                {/* The swatch repeats the colour the table uses, so the chip teaches the key.
                    Decorative — the crew name beside it is what carries the meaning. */}
                <span
                  aria-hidden="true"
                  className={`size-2.5 rounded-full ${CREW_SWATCH[crew.tone]}`}
                />
                {crew.name}
              </Link>
            )
          })}
        </FilterGroup>
      ) : null}

      {isFiltered ? (
        <p className="text-xs text-ink-subtle">
          <Link
            href="/properties"
            className="font-medium text-primary underline decoration-primary/40 underline-offset-2"
          >
            Clear filters
          </Link>
        </p>
      ) : null}
    </div>
  )
}
