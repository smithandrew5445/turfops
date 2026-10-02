import Link from 'next/link'

import {
  CUSTOMER_STATUSES,
  CUSTOMER_STATUS_LABEL,
  type CustomerList,
  type CustomerListFilters as Filters,
} from './customer-list-view-model'

// THE FILTER BAR AND THE SEARCH BOX — a Server Component with no client bundle at all.
//
// Every status control is an <a> to this same route with different search params, and the search is
// a plain `<form method="get">`. That means the browser's back button undoes a filter, a filtered or
// searched view is a shareable URL, and the whole thing works with JS disabled.
//
// THE SEARCH IS THE FIRST ONE IN THE APP, so the shape is worth stating. Two candidates:
//
//   A CLIENT-SIDE FILTER over rows already on the page. Rejected: it needs 'use client', it cannot
//   be linked to or bookmarked, and it silently stops working the moment the list is paginated —
//   at which point it is filtering a page rather than the book, which is a wrong answer rendered
//   confidently.
//
//   A `<form method="get">` POSTING TO THIS ROUTE, which is what this is. The browser assembles
//   `?q=hoa` and navigates; the Server Component re-queries. No JavaScript, no debounce, no
//   router.push, and the URL is the state — so "the HOA accounts" is a link the owner can bookmark.
//
// The cost is one keystroke: the operator presses Enter rather than seeing results as they type. On
// an office desktop against ten accounts that is the right trade, and it is the only one of the two
// that is still correct at a thousand.

const STATUS_OPTIONS = [
  { value: 'all', label: 'All accounts' },
  // Derived from the enum rather than hand-listed, so a status added to the schema cannot leave a
  // chip missing — which is exactly the gap this ticket found for `inactive`.
  ...CUSTOMER_STATUSES.map((status) => ({ value: status, label: CUSTOMER_STATUS_LABEL[status] })),
] as const

/**
 * A link to this same list with one filter changed.
 *
 * Defaults are OMITTED from the query string, so the unfiltered list has a clean URL and the "clear"
 * link is just the bare route. Built from the filters the QUERY reported rather than from the raw
 * URL, so a rejected param cannot leave the controls disagreeing with the rows.
 */
export function customerListHref(filters: Filters, overrides: Partial<Filters> = {}): string {
  const next = { ...filters, ...overrides }
  const params = new URLSearchParams()
  if (next.status !== 'all') params.set('status', next.status)
  if (next.q !== null) params.set('q', next.q)
  if (next.sort !== 'name') params.set('sort', next.sort)
  if (next.dir !== 'asc') params.set('dir', next.dir)
  const query = params.toString()
  return query === '' ? '/customers' : `/customers?${query}`
}

const CHIP_BASE =
  'inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors'
const CHIP_OFF =
  'border-hairline-strong bg-surface text-ink-muted hover:border-primary hover:text-primary'
const CHIP_ON = 'border-primary bg-primary text-primary-ink'

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    // A real fieldset-equivalent grouping: the group name is announced with each option, so a
    // screen-reader user hears "Standing: Suspended" rather than an orphaned "Suspended".
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="font-display text-xs font-semibold tracking-wide text-ink-subtle uppercase">
        {label}
      </span>
      {children}
    </div>
  )
}

export function CustomerListFilters({
  filters,
  counts,
}: {
  filters: Filters
  counts: CustomerList['counts']
}) {
  const isFiltered = filters.status !== 'all' || filters.q !== null

  return (
    <div className="mt-4 flex flex-col gap-3 rounded-md border border-hairline bg-surface px-4 py-3">
      {/*
        A GET FORM, so the browser builds the query string and navigates — no client JS involved.
        `action="/customers"` rather than a bare submit, because a GET form posting to its own URL
        would otherwise carry the existing query string in the action and end up with it twice.
      */}
      <form method="get" action="/customers" role="search" className="flex flex-wrap gap-2">
        <div className="min-w-0 flex-1">
          <label
            htmlFor="customer-search"
            className="block font-display text-xs font-semibold tracking-wide text-ink-subtle uppercase"
          >
            Search by name
          </label>
          <input
            id="customer-search"
            // `type="search"` rather than `text`: it gets the browser's own clear affordance and is
            // announced as a search field, both for free and neither reimplemented.
            type="search"
            name="q"
            // Round-tripped from the filters the QUERY applied, so the box shows what was actually
            // searched — a rejected over-length term leaves an empty box rather than text that does
            // not match the rows.
            defaultValue={filters.q ?? ''}
            maxLength={80}
            placeholder="Ridgeline, Petrosky, Weaver Lake…"
            autoComplete="off"
            className="mt-1 h-9 w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle"
          />
        </div>

        {/*
          THE STATUS FILTER SURVIVES A SEARCH, and this hidden input is what makes that true. Without
          it, submitting the form would drop `?status=suspended` — the browser sends only the form's
          own fields — and the operator narrowing "suspended accounts" then searching a name would
          silently be searching all ten. Sort and direction ride along for the same reason.
        */}
        {filters.status !== 'all' ? (
          <input type="hidden" name="status" value={filters.status} />
        ) : null}
        {filters.sort !== 'name' ? <input type="hidden" name="sort" value={filters.sort} /> : null}
        {filters.dir !== 'asc' ? <input type="hidden" name="dir" value={filters.dir} /> : null}

        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="h-9 rounded-sm bg-primary px-3 text-sm font-semibold text-primary-ink hover:bg-primary-hover"
          >
            Search
          </button>
          {/*
            RESET IS A LINK, NOT A BUTTON, and that is deliberate: clearing a search is a navigation
            to the unsearched URL, so it must be middle-clickable and must work with JS off. A
            <button> that cleared the input would need JavaScript and would leave the URL — the
            actual state — untouched.
          */}
          {filters.q !== null ? (
            <Link
              href={customerListHref(filters, { q: null })}
              className="h-9 rounded-sm border-2 border-hairline-strong bg-surface px-3 pt-1.5 text-sm font-semibold text-ink hover:border-primary hover:text-primary"
            >
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      {/* "Standing", not "Status": the word on screen should say what the axis MEANS, and an
          account's standing is the thing an operator is filtering for. */}
      <FilterGroup label="Standing">
        {STATUS_OPTIONS.map((option) => {
          const selected = filters.status === option.value
          const n = option.value === 'all' ? counts.total : counts[option.value]
          return (
            <Link
              key={option.value}
              href={customerListHref(filters, { status: option.value })}
              // `page` rather than `true`: this is the current filter state within a listing, which
              // is what aria-current="page" is for on a same-route link set.
              aria-current={selected ? 'page' : undefined}
              className={`${CHIP_BASE} ${selected ? CHIP_ON : CHIP_OFF}`}
            >
              {option.label}
              <span className="tabular opacity-70">{n}</span>
            </Link>
          )
        })}
      </FilterGroup>

      {isFiltered ? (
        <p className="text-xs text-ink-subtle">
          <Link
            href="/customers"
            className="font-medium text-primary underline decoration-primary/40 underline-offset-2"
          >
            Clear filters and search
          </Link>
        </p>
      ) : null}
    </div>
  )
}
