import { ArrowDown, ArrowUp } from 'lucide-react'
import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { propertyListHref } from './property-list-filters'
import {
  CREW_SWATCH,
  type PropertyList,
  type PropertyListFilters as Filters,
  type PropertyListRow,
} from './property-list-view-model'

// THE BOOK OF BUSINESS, as a real table.
//
// A real <table> with real <th scope>, not a grid of divs: this is tabular data, the office
// reads down a column, and a screen reader needs the header association to say "Crew: Crew A"
// when the cell is reached. A div grid would need six ARIA attributes to imitate what four
// elements of HTML already do (docs/standards.md § Accessibility: semantic HTML first).
//
// COLOUR IS NEVER THE ONLY CARRIER OF MEANING. The crew swatch is aria-hidden and always sits
// beside the crew's NAME; suspended and archived states are worded badges, not tints. A reader
// who cannot distinguish the five tones loses a scanning shortcut and no information.

const PROPERTY_TYPE_LABEL: Record<PropertyListRow['propertyType'], string> = {
  residential: 'Residential',
  commercial: 'Commercial',
  industrial: 'Industrial',
  municipal: 'Municipal',
}

const TH = 'px-3 py-2 text-left font-display text-xs font-semibold tracking-wide text-ink-muted uppercase'
const TD = 'px-3 py-2.5 align-top'

/**
 * A sortable column header.
 *
 * The control is a LINK, so sorting is a URL, works without JS, and the back button undoes it.
 * The accessible name states the action ("Sort by crew, ascending"), because a bare "Crew" with
 * an arrow glyph tells a screen-reader user nothing about what activating it does. `aria-sort`
 * on the cell is what conveys the CURRENT state — the two are different jobs.
 */
function SortableHeader({
  label,
  column,
  filters,
  className,
}: {
  label: string
  column: Filters['sort']
  filters: Filters
  className?: string
}) {
  const isActive = filters.sort === column
  const nextDir = isActive && filters.dir === 'asc' ? 'desc' : 'asc'
  const Arrow = filters.dir === 'asc' ? ArrowUp : ArrowDown

  return (
    <th
      scope="col"
      // 'none' rather than omitting it: an unsorted sortable column must still announce itself
      // as sortable, and only the active one carries a direction.
      aria-sort={isActive ? (filters.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`${TH} ${className ?? ''}`}
    >
      <Link
        href={propertyListHref(filters, { sort: column, dir: nextDir })}
        aria-label={`Sort by ${label.toLowerCase()}, ${nextDir === 'asc' ? 'ascending' : 'descending'}`}
        className="inline-flex items-center gap-1 rounded-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {label}
        {isActive ? <Arrow aria-hidden="true" className="size-3" /> : null}
      </Link>
    </th>
  )
}

function CrewCell({ crew }: { crew: PropertyListRow['crew'] }) {
  if (crew === null) {
    // "Unassigned" as words, not an empty cell. A blank reads as missing data; this is a real
    // state — a property with no non-canceled visit has no crew yet.
    return <span className="text-sm text-ink-subtle">Unassigned</span>
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-ink">
      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${CREW_SWATCH[crew.tone]}`} />
      {crew.name}
    </span>
  )
}

export function PropertyListTable({
  rows,
  filters,
}: {
  rows: readonly PropertyListRow[]
  filters: Filters
}) {
  return (
    <div className="mt-4 overflow-x-auto rounded-md border border-hairline bg-surface">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Properties, one row per service address, with the crew that most recently worked it and
          the standing of the account it belongs to.
        </caption>
        <thead className="border-b border-hairline bg-sunken">
          <tr>
            <SortableHeader label="Address" column="address" filters={filters} />
            <SortableHeader label="Customer" column="customer" filters={filters} />
            <SortableHeader label="Crew" column="crew" filters={filters} />
            <th scope="col" className={TH}>
              Type
            </th>
            <th scope="col" className={TH}>
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-hairline last:border-0 hover:bg-sunken">
              {/* The address is the row header — it is how the operator identifies the record,
                  not the id and not the customer. `scope="row"` means a screen reader repeats it
                  as it moves across the row. */}
              <th scope="row" className={`${TD} text-left font-normal`}>
                <Link
                  href={`/properties/${row.id}`}
                  className="font-medium text-ink underline decoration-hairline-strong underline-offset-2 hover:text-primary hover:decoration-primary"
                >
                  {row.addressLine1}
                  {row.addressLine2 ? `, ${row.addressLine2}` : ''}
                </Link>
                <span className="tabular block text-xs text-ink-muted">
                  {row.city}, {row.state} {row.postalCode}
                </span>
                {/* The operator's own shorthand ("pool area"), which is the only thing telling
                    six HOA properties on one street apart. */}
                {row.label ? (
                  <span className="block text-xs text-ink-subtle">{row.label}</span>
                ) : null}
              </th>

              <td className={TD}>
                <Link
                  href={`/customers/${row.customerId}`}
                  className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
                >
                  {row.customerName}
                </Link>
              </td>

              <td className={TD}>
                <CrewCell crew={row.crew} />
              </td>

              <td className={`${TD} text-ink-muted`}>{PROPERTY_TYPE_LABEL[row.propertyType]}</td>

              <td className={TD}>
                <span className="flex flex-wrap gap-1.5">
                  {/* A suspended account must be unmissable: the consequence of missing it is a
                      crew doing unpaid work (domain-rules §5). Worded, so it survives a
                      greyscale print and a colour-blind reader. */}
                  {row.customerStatus === 'suspended' ? (
                    <Badge tone="danger">Suspended</Badge>
                  ) : null}
                  {row.customerStatus === 'inactive' ? <Badge tone="idle">Inactive</Badge> : null}
                  {/* Two axes, two badges. An archived property on an active account is a real
                      row, and one merged label would misdescribe it. */}
                  {row.isActive ? null : <Badge tone="idle">Archived</Badge>}
                  {row.customerStatus === 'active' && row.isActive ? (
                    <span className="text-xs text-ink-subtle">Active</span>
                  ) : null}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The count line above the table, phrased in trade vocabulary rather than "5 results". */
export function PropertyListSummary({
  rows,
  counts,
}: {
  rows: readonly PropertyListRow[]
  counts: PropertyList['counts']
}) {
  const shown = rows.length
  return (
    // A polite live region: filtering is a navigation, so the new count is announced rather
    // than the reader having to go hunting for what changed.
    <p aria-live="polite" className="mt-3 text-sm text-ink-muted">
      <span className="tabular font-medium text-ink">{shown}</span>
      {shown === 1 ? ' property' : ' properties'}
      {shown === counts.total ? null : (
        <>
          {' of '}
          <span className="tabular">{counts.total}</span>
        </>
      )}
      {counts.suspended > 0 ? (
        <>
          <span aria-hidden="true"> · </span>
          <span className="font-medium text-danger-ink">
            {counts.suspended} on suspended accounts
          </span>
        </>
      ) : null}
    </p>
  )
}
