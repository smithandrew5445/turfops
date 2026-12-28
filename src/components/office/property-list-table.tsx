import { ArrowDown, ArrowUp, Ban } from 'lucide-react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import {
  CREW_SWATCH,
  groupByCity,
  propertyListHref,
  type PropertyListFilters as Filters,
  type PropertyListRow,
} from './property-list-view-model'

// THE BOOK OF BUSINESS, read like an address book: by town, then by street.
//
// A real <table>, because the office reads down a column and a screen reader needs the header
// association. Each town is a <tbody> with a row-group header, so the town is said once rather than
// repeated on every line.
//
// Colour never carries meaning alone: the crew swatch sits beside the crew's name, and a hold is words.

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
      aria-sort={isActive ? (filters.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-2.5 sm:px-4 text-left text-sm font-medium text-ink-muted', className)}
    >
      <Link
        href={propertyListHref(filters, { sort: column, dir: nextDir })}
        aria-label={`Sort by ${label.toLowerCase()}, ${nextDir === 'asc' ? 'ascending' : 'descending'}`}
        className={cn(
          'inline-flex min-h-10 items-center gap-1 hover:text-ink hover:underline',
          isActive && 'text-ink',
        )}
      >
        {label}
        {isActive ? <Arrow aria-hidden="true" className="size-3.5" /> : null}
      </Link>
    </th>
  )
}

/** When a crew is next there and which one: the question behind most look-ups. */
function VisitCell({ row }: { row: PropertyListRow }) {
  const isBooked = row.nextVisitLabel !== null
  return (
    <>
      <span className={cn('tabular block', isBooked ? 'font-medium text-ink' : 'text-ink-muted')}>
        {row.nextVisitLabel ?? 'Nothing booked'}
      </span>
      <span className="flex flex-wrap gap-x-3 text-sm text-ink-muted">
        {!isBooked && row.lastVisitLabel !== null ? (
          <span className="tabular">{row.lastVisitLabel}</span>
        ) : null}
        {row.crew !== null ? (
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" className={cn('size-3 shrink-0 rounded-sm', CREW_SWATCH[row.crew.tone])} />
            {row.crew.name}
          </span>
        ) : isBooked ? (
          // Booked with nobody on it is something to fix, so it is said rather than left blank.
          <span className="font-medium text-skipped-ink">No crew yet</span>
        ) : null}
      </span>
    </>
  )
}

function PropertyRow({ row, showCity }: { row: PropertyListRow; showCity: boolean }) {
  const isOnHold = row.customerStatus === 'suspended'
  return (
    <tr className={cn('border-t border-hairline align-top', isOnHold ? 'bg-danger-soft' : 'hover:bg-sunken')}>
      <th scope="row" className="px-2.5 sm:px-4 py-2.5 text-left font-normal">
        <Link
          href={`/properties/${row.id}`}
          className="lettering text-xl leading-snug font-semibold text-ink hover:underline"
        >
          {row.addressLine1}
          {row.addressLine2 ? `, ${row.addressLine2}` : ''}
        </Link>
        {/* The operator's own name for the place, which is what tells an HOA's six addresses apart. */}
        {row.label ? <span className="block text-sm text-ink-muted">{row.label}</span> : null}
        {showCity ? <span className="block text-sm text-ink-muted">{row.city}</span> : null}
        {isOnHold ? (
          <span className="flex items-center gap-1.5 text-sm font-semibold text-danger-ink">
            <Ban aria-hidden="true" className="size-3.5 shrink-0" />
            Account on hold, do not work
          </span>
        ) : null}
        {row.customerStatus === 'inactive' ? (
          <span className="block text-sm text-ink-muted">Account closed</span>
        ) : row.isActive ? null : (
          <span className="block text-sm text-ink-muted">No longer serviced</span>
        )}
      </th>
      <td className="px-2.5 sm:px-4 py-2.5">
        <Link href={`/customers/${row.customerId}`} className="text-ink underline decoration-hairline-strong underline-offset-3 hover:decoration-ink">
          {row.customerName}
        </Link>
        {/* Residential is the ordinary case, so only the others are named. */}
        {row.propertyType === 'residential' ? null : (
          <span className="block text-sm text-ink-muted capitalize">{row.propertyType}</span>
        )}
      </td>
      <td className="px-2.5 sm:px-4 py-2.5">
        <VisitCell row={row} />
      </td>
    </tr>
  )
}

export function PropertyListTable({
  rows,
  filters,
}: {
  rows: readonly PropertyListRow[]
  filters: Filters
}) {
  // Town headings only mean something while the rows are in town order.
  const byCity = filters.sort === 'address'

  return (
    <div className="overflow-x-auto rounded-md border border-hairline-strong bg-surface">
      <table className="w-full table-fixed border-collapse text-base">
        <caption className="sr-only">
          Properties, one row per address, with the customer and the next visit.
        </caption>
        <thead>
          <tr>
            <SortableHeader label="Address" column="address" filters={filters} className="w-2/5" />
            <SortableHeader label="Customer" column="customer" filters={filters} />
            <SortableHeader label="Next visit" column="next" filters={filters} />
          </tr>
        </thead>
        {byCity ? (
          groupByCity(rows).map((group) => (
            <tbody key={group.city}>
              <tr className="border-t border-hairline-strong bg-sunken">
                <th scope="rowgroup" colSpan={3} className="px-2.5 sm:px-4 py-1.5 text-left text-sm font-semibold text-ink">
                  {group.city}
                  <span className="tabular ml-2 font-normal text-ink-muted">{group.rows.length}</span>
                </th>
              </tr>
              {group.rows.map((row) => (
                <PropertyRow key={row.id} row={row} showCity={false} />
              ))}
            </tbody>
          ))
        ) : (
          <tbody>
            {rows.map((row) => (
              <PropertyRow key={row.id} row={row} showCity />
            ))}
          </tbody>
        )}
      </table>
    </div>
  )
}
