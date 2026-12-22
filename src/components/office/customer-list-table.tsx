import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { customerListHref } from './customer-list-filters'
import {
  CUSTOMER_STATUS_LABEL,
  CUSTOMER_STATUS_TONE,
  CUSTOMER_TYPE_LABEL,
  type CustomerList,
  type CustomerListFilters as Filters,
  type CustomerListRow,
} from './customer-list-view-model'

// THE CUSTOMER TABLE — a real <table>, because this is tabular data and the office scans down a
// column. Semantic HTML first (docs/standards.md § Accessibility): a grid of divs would need
// role="table" plus row and cell roles to say the same thing worse.
//
// A Server Component with no client bundle. Every sort control is a link to this same route.

/** A sortable column header. The arrow is the affordance and the aria-sort is the announcement. */
function SortHeader({
  filters,
  column,
  label,
  align = 'left',
}: {
  filters: Filters
  column: Filters['sort']
  label: string
  align?: 'left' | 'right'
}) {
  const isActive = filters.sort === column
  // Clicking the ACTIVE column flips direction; clicking an inactive one starts ascending. That is
  // the behaviour every table in every tool has, and deviating from it costs an operator a click
  // they did not expect to spend.
  const nextDir = isActive && filters.dir === 'asc' ? 'desc' : 'asc'

  return (
    <th
      scope="col"
      // `aria-sort` on the header is how a screen reader announces the current ordering. Only the
      // active column carries it — declaring "none" on every other column is noise.
      aria-sort={isActive ? (filters.dir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={`px-3 py-2.5 font-display text-xs font-semibold tracking-wide text-ink-subtle uppercase ${
        align === 'right' ? 'text-right' : 'text-left'
      }`}
    >
      <Link
        href={customerListHref(filters, { sort: column, dir: nextDir })}
        className="inline-flex items-center gap-1 rounded-sm hover:text-primary"
      >
        {label}
        {/* Decorative: the aria-sort above carries the meaning, so the glyph must not be read out
            as text. */}
        <span aria-hidden="true" className="text-[0.625rem]">
          {isActive ? (filters.dir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </Link>
    </th>
  )
}

/** A plain header for a column that is not sortable. Contact is not sortable deliberately — sorting
 *  by a phone number answers no question anybody has. */
function PlainHeader({ label }: { label: string }) {
  return (
    <th
      scope="col"
      className="px-3 py-2.5 text-left font-display text-xs font-semibold tracking-wide text-ink-subtle uppercase"
    >
      {label}
    </th>
  )
}

/**
 * The contact cell — the person we actually call, with a dialable number and a mailable address.
 *
 * `tel:` and `mailto:` rather than plain strings, matching the property record's contact panel: the
 * office user calls the customer from this screen, and a plain string forces a copy-paste. The
 * punctuation is stripped from the `tel:` href only — the visible number keeps "(612) 555-0116",
 * which is the form the owner reads back over the phone.
 */
function ContactCell({ row }: { row: CustomerListRow }) {
  const hasAny =
    row.billingContactName !== null || row.billingPhone !== null || row.billingEmail !== null

  if (!hasAny) {
    // A real state and not an error: an account can be opened with a name alone. Says what is
    // missing rather than leaving three silent blanks, and the row's name links to the record where
    // it can be added.
    return <span className="text-xs text-ink-subtle">No contact recorded</span>
  }

  return (
    <div className="space-y-0.5 text-sm">
      {/* Shown only when it differs from the account name. Six of the ten accounts are residential
          and billed to the person the account is named after, and repeating "Marge Hollen" beside
          "Marge Hollen" is noise that makes the rows that DO have a separate AP contact harder to
          spot. */}
      {row.billingContactName !== null && row.billingContactName !== row.name ? (
        <p className="text-ink">{row.billingContactName}</p>
      ) : null}
      {row.billingPhone !== null ? (
        <p>
          <a
            href={`tel:${row.billingPhone.replace(/[^\d+]/g, '')}`}
            className="inline-flex min-h-6 items-center tabular text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
          >
            {row.billingPhone}
          </a>
        </p>
      ) : null}
      {row.billingEmail !== null ? (
        <p>
          <a
            href={`mailto:${row.billingEmail}`}
            className="inline-flex min-h-6 items-center break-all text-xs text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
          >
            {row.billingEmail}
          </a>
        </p>
      ) : null}
    </div>
  )
}

export function CustomerListTable({
  rows,
  filters,
}: {
  rows: readonly CustomerListRow[]
  filters: Filters
}) {
  return (
    <div className="mt-4 overflow-x-auto rounded-md border border-hairline bg-surface">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Customer accounts, with contact details, property count, and account standing.
        </caption>
        <thead className="border-b border-hairline bg-sunken">
          <tr>
            <SortHeader filters={filters} column="name" label="Account" />
            <PlainHeader label="Contact" />
            <SortHeader filters={filters} column="properties" label="Properties" align="right" />
            <PlainHeader label="Standing" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-hairline last:border-0 hover:bg-sunken">
              <th scope="row" className="px-3 py-2.5 text-left align-top font-normal">
                {/* THE WHOLE NAME IS THE LINK, and the row header is the name — so a screen-reader
                    user hears the account name with every cell in the row rather than "column 3,
                    2". */}
                <Link
                  href={`/customers/${row.id}`}
                  className="font-medium text-ink underline decoration-hairline-strong underline-offset-2 hover:text-primary"
                >
                  {row.name}
                </Link>
                <p className="mt-0.5 text-xs text-ink-subtle">{CUSTOMER_TYPE_LABEL[row.type]}</p>
              </th>
              <td className="px-3 py-2.5 align-top">
                <ContactCell row={row} />
              </td>
              <td className="px-3 py-2.5 text-right align-top">
                {/* `tabular` so the digits line up down the column — the whole reason to
                    right-align a count. */}
                <span className="tabular text-ink">{row.propertyCount}</span>
                {/* The unit as a screen-reader-only word, because a bare "3" in a column headed
                    "Properties" is clear visually and ambiguous when read aloud out of context. */}
                <span className="sr-only">
                  {' '}
                  {row.propertyCount === 1 ? 'property' : 'properties'}
                </span>
              </td>
              <td className="px-3 py-2.5 align-top">
                {/* Colour is never the only carrier of meaning: the badge has a text label
                    (docs/standards.md § Accessibility), and "Closed" rather than "Inactive" so it
                    cannot be misread as a synonym of "Suspended". */}
                <Badge tone={CUSTOMER_STATUS_TONE[row.status]} size="sm">
                  {CUSTOMER_STATUS_LABEL[row.status]}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The one-line summary above the table.
 *
 * Says what is on screen and, when a filter or a search is narrowing it, what is not — so the
 * operator seeing two rows out of ten knows why. The alternative (a bare row count) reads as "you
 * only have two customers", which is a wrong statement about the business.
 */
export function CustomerListSummary({
  rows,
  counts,
  filters,
}: {
  rows: readonly CustomerListRow[]
  counts: CustomerList['counts']
  filters: Filters
}) {
  const shown = rows.length
  const totalProperties = rows.reduce((sum, row) => sum + row.propertyCount, 0)
  const isNarrowed = shown !== counts.bookTotal

  return (
    <p className="mt-3 text-sm text-ink-muted">
      <span className="tabular font-medium text-ink">{shown}</span>{' '}
      {shown === 1 ? 'account' : 'accounts'}
      {isNarrowed ? (
        <>
          {' '}
          of <span className="tabular">{counts.bookTotal}</span>
          {filters.q !== null ? <> matching “{filters.q}”</> : null}
        </>
      ) : null}
      <span aria-hidden="true"> · </span>
      <span className="tabular">{totalProperties}</span>{' '}
      {totalProperties === 1 ? 'property' : 'properties'} between them
    </p>
  )
}
