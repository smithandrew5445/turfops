import Link from 'next/link'
import { cn } from '@/lib/utils'
import {
  CREW_SWATCH,
  propertyListHref,
  type PropertyList,
  type PropertyListFilters as Filters,
  type PropertyView,
} from './property-list-view-model'

// FINDING A PROPERTY: search first, because an office user arrives with an address or a name in hand.
//
// Links and a GET form, so this is a Server Component: the back button undoes a filter, a filtered
// view is a shareable URL, and it works without JavaScript.

const VIEWS: readonly { value: PropertyView; label: string }[] = [
  { value: 'serviced', label: 'Serviced' },
  { value: 'hold', label: 'On hold' },
  { value: 'former', label: 'No longer serviced' },
]

export function PropertyListSearch({ filters }: { filters: Filters }) {
  return (
    <form method="get" action="/properties" role="search" className="max-w-xl">
      <label htmlFor="property-search" className="block text-sm font-medium text-ink">
        Find a property
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id="property-search"
          type="search"
          name="q"
          // From the filters the query applied, so the box never shows a search that did not run.
          defaultValue={filters.q ?? ''}
          maxLength={80}
          placeholder="Street, customer or city"
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-sm border-2 border-hairline-strong bg-surface px-3 text-base text-ink placeholder:text-ink-subtle"
        />
        <button
          type="submit"
          className="h-11 rounded-sm bg-primary px-5 text-base font-semibold text-primary-ink hover:bg-primary-hover"
        >
          Search
        </button>
      </div>
    </form>
  )
}

const TAB = 'inline-flex min-h-11 items-center gap-2 border-b-3 text-base whitespace-nowrap'
const TAB_ON = 'border-primary font-semibold text-ink'
const TAB_OFF = 'border-transparent text-ink-muted hover:border-hairline-strong hover:text-ink'

export function PropertyListFilters({
  filters,
  counts,
  crews,
}: {
  filters: Filters
  counts: PropertyList['counts']
  crews: PropertyList['crews']
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 border-b border-hairline-strong">
      <nav aria-label="Which properties" className="flex flex-wrap gap-x-6">
        {VIEWS.map(({ value, label }) => {
          const selected = filters.q === null && filters.view === value
          return (
            <Link
              key={value}
              // The crew is dropped: it may have nothing in the next view.
              href={propertyListHref(filters, { view: value, crew: null })}
              aria-current={selected ? 'page' : undefined}
              className={cn(TAB, selected ? TAB_ON : TAB_OFF)}
            >
              {label}
              <span
                className={cn(
                  'tabular font-normal',
                  value === 'hold' && counts.hold > 0 && 'font-semibold text-danger-ink',
                )}
              >
                {counts[value]}
              </span>
            </Link>
          )
        })}
      </nav>

      {/* With one crew there is nothing to choose between. */}
      {filters.q === null && (crews.length > 1 || filters.crew !== null) ? (
        <nav aria-label="Which crew" className="flex flex-wrap gap-x-5">
          <Link
            href={propertyListHref(filters, { crew: null })}
            aria-current={filters.crew === null ? 'page' : undefined}
            className={cn(TAB, filters.crew === null ? TAB_ON : TAB_OFF)}
          >
            Any crew
          </Link>
          {crews.map((crew) => {
            const selected = filters.crew?.toLowerCase() === crew.name.toLowerCase()
            return (
              <Link
                key={crew.name}
                href={propertyListHref(filters, { crew: crew.name })}
                aria-current={selected ? 'page' : undefined}
                className={cn(TAB, selected ? TAB_ON : TAB_OFF)}
              >
                <span aria-hidden="true" className={cn('size-3 rounded-sm', CREW_SWATCH[crew.tone])} />
                {crew.name}
              </Link>
            )
          })}
        </nav>
      ) : null}
    </div>
  )
}
