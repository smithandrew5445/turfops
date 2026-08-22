import { ArrowDown, ArrowUp } from 'lucide-react'
import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { equipmentListHref } from './equipment-list-filters'
import {
  EQUIPMENT_CATEGORY_LABEL,
  EQUIPMENT_STATUS_LABEL,
  EQUIPMENT_STATUS_TONE,
  type EquipmentList,
  type EquipmentListFilters as Filters,
  type EquipmentListRowWithMoney,
} from './equipment-list-view-model'

// THE FLEET, as a real table.
//
// A real <table> with real <th scope>, not a grid of divs: this is tabular data, the office reads
// down a column ("what's in the shop"), and a screen reader needs the header association to say
// "Rides on: Mowing trailer" when the cell is reached (docs/standards.md § Accessibility:
// semantic HTML first).
//
// COLOUR IS NEVER THE ONLY CARRIER OF MEANING. Every lifecycle state is a WORDED badge — "In the
// shop", "Sold" — so a greyscale print and a colour-blind reader lose a scanning shortcut and no
// information.

const TH =
  'px-3 py-2 text-left font-display text-xs font-semibold tracking-wide text-ink-muted uppercase'
const TD = 'px-3 py-2.5 align-top'

/**
 * A sortable column header. The control is a LINK, so sorting is a URL, works without JS, and the
 * back button undoes it. The accessible name states the action, because a bare "Status" with an
 * arrow glyph tells a screen-reader user nothing about what activating it does; `aria-sort` on the
 * cell conveys the CURRENT state. Two different jobs.
 */
function SortableHeader({
  label,
  column,
  filters,
}: {
  label: string
  column: Filters['sort']
  filters: Filters
}) {
  const isActive = filters.sort === column
  const nextDir = isActive && filters.dir === 'asc' ? 'desc' : 'asc'
  const Arrow = filters.dir === 'asc' ? ArrowUp : ArrowDown

  return (
    <th
      scope="col"
      // 'none' rather than omitting it: an unsorted sortable column must still announce itself as
      // sortable, and only the active one carries a direction.
      aria-sort={isActive ? (filters.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={TH}
    >
      <Link
        href={equipmentListHref(filters, { sort: column, dir: nextDir })}
        aria-label={`Sort by ${label.toLowerCase()}, ${nextDir === 'asc' ? 'ascending' : 'descending'}`}
        className="inline-flex items-center gap-1 rounded-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {label}
        {isActive ? <Arrow aria-hidden="true" className="size-3" /> : null}
      </Link>
    </th>
  )
}

/**
 * WHAT THIS MACHINE RIDES ON — and the cell where a null must not read as an error.
 *
 * It is August. The plows are off the trucks and on a stand in the shop, so both plows and the
 * V-box have no carrier and THAT IS THE TRUE STATE OF THE FLEET (green-thumb, 2026-08-21). So a
 * null renders as a quiet em dash with an sr-only explanation, never as "Missing", never with a
 * warning tint, and never as a completeness bar. A UI that flags the true state as incomplete
 * teaches the operator to fill it with a lie, and a lie about which truck a blade is on is what
 * makes the 3am question unanswerable.
 *
 * A CARRIER row says what it is carrying instead, which is the load list — "what is on Crew A's
 * trailer" is the other question `parent_equipment_id` exists to answer.
 */
function CarrierCell({ row }: { row: EquipmentListRowWithMoney }) {
  if (row.carrier !== null) {
    return (
      <Link
        href={`/equipment/${row.carrier.id}/edit`}
        className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
      >
        {row.carrier.name}
      </Link>
    )
  }

  if (row.attachmentCount > 0) {
    return (
      <span className="text-sm text-ink-muted">
        Carrying{' '}
        <span className="tabular font-medium text-ink">{row.attachmentCount}</span>
        {row.attachmentCount === 1 ? ' machine' : ' machines'}
      </span>
    )
  }

  return (
    <span className="text-ink-subtle">
      <span aria-hidden="true">—</span>
      {/* The screen reader gets the fact, not a silent dash — and the fact is "free-standing",
          which is a state, not an absence. */}
      <span className="sr-only">Free-standing</span>
    </span>
  )
}

/** Make, model and year, collapsed into the one line a dealer or an insurer asks for. All three
 *  are optional on the column because nobody has the serial to hand at 6am, so this renders
 *  whatever is there and nothing when none of it is. */
function IdentityLine({ row }: { row: EquipmentListRowWithMoney }) {
  const parts = [row.year === null ? null : String(row.year), row.make, row.model].filter(
    (part): part is string => part !== null && part !== '',
  )
  if (parts.length === 0) return null
  return <span className="block text-xs text-ink-muted">{parts.join(' ')}</span>
}

/**
 * WHICH CREW HAS IT, AND THE WAY INTO THE HISTORY (TURF-033).
 *
 * The cell is a link to `/equipment/[id]/assignments` whether or not a crew holds the machine,
 * because both answers lead to the same next question — "since when", or "why has nobody got it".
 * Before this column, `crew_equipment_assignments` had no reader anywhere in the app and the only
 * way to see who ran a machine was hand-typed SQL.
 *
 * A NULL IS NOT AN ERROR HERE, for the same reason it is not in `CarrierCell`. A plow between
 * seasons is assigned to nobody and that is the true state — and it is the state whose LENGTH is the
 * most useful number in the history ("mounted 19 weeks"). No warning tint, no "Unassigned" in red.
 */
function AssignedCell({
  row,
  openAssignments,
}: {
  row: EquipmentListRowWithMoney
  openAssignments: ReadonlyMap<string, { crewName: string; assignedOn: string }>
}) {
  const open = openAssignments.get(row.id)
  const href = `/equipment/${row.id}/assignments`

  if (open === undefined) {
    return (
      <Link
        href={href}
        className="text-ink-subtle underline decoration-hairline-strong underline-offset-2 hover:text-primary"
      >
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not assigned — see the assignment history</span>
      </Link>
    )
  }

  return (
    <Link href={href} className="group inline-block">
      <span className="font-medium text-ink underline decoration-hairline-strong underline-offset-2 group-hover:text-primary">
        {open.crewName}
      </span>
      <span className="tabular block text-xs text-ink-subtle">since {open.assignedOn}</span>
    </Link>
  )
}

export function EquipmentListTable({
  rows,
  filters,
  openAssignments,
}: {
  rows: readonly EquipmentListRowWithMoney[]
  filters: Filters
  /** Who currently holds each machine, keyed by equipment id. Absent means nobody — the free-standing
   *  case, which is ordinary. Passed in rather than joined into the list query so the fleet list and
   *  the history screen read the same one-open-row predicate from one place. */
  openAssignments: ReadonlyMap<string, { crewName: string; assignedOn: string }>
}) {
  return (
    <div className="mt-4 overflow-x-auto rounded-md border border-hairline bg-surface">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Equipment, one row per machine, with what it is, what state it is in, what it rides on,
          and what it cost.
        </caption>
        <thead className="border-b border-hairline bg-sunken">
          <tr>
            <SortableHeader label="Machine" column="name" filters={filters} />
            <SortableHeader label="Kind" column="category" filters={filters} />
            <SortableHeader label="Status" column="status" filters={filters} />
            <th scope="col" className={TH}>
              Rides on
            </th>
            {/* WHO HAS IT — the first reader `crew_equipment_assignments` has ever had, and the way
                into the append-only history (TURF-033). */}
            <th scope="col" className={TH}>
              Assigned to
            </th>
            <th scope="col" className={TH}>
              Division
            </th>
            {/* MONEY ON AN OFFICE SCREEN ONLY. This whole table is behind
                `equipment:read:list`, which crew is forbidden by a module-load invariant
                (src/lib/auth/roles.ts). There is no crew-reachable surface in this ticket at all.
                Right-aligned and tabular, because a column of amounts is compared down its digits.
                NOTE FOR WHOEVER ADDS A COST-PER-HOUR COLUMN HERE: read ADR-0014 first. Hours are
                unmeasured on most of this fleet, so that number is three stacked guesses. */}
            <th scope="col" className={`${TH} text-right`}>
              Paid
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-hairline last:border-0 hover:bg-sunken">
              {/* The machine's NAME is the row header — it is what the crew calls it over the
                  radio and how the operator identifies the record, not the id and not the make.
                  `scope="row"` means a screen reader repeats it as it moves across the row. */}
              <th scope="row" className={`${TD} text-left font-normal`}>
                <Link
                  href={`/equipment/${row.id}/edit`}
                  className="font-medium text-ink underline decoration-hairline-strong underline-offset-2 hover:text-primary hover:decoration-primary"
                >
                  {row.name}
                </Link>
                <IdentityLine row={row} />
              </th>

              <td className={`${TD} text-ink-muted`}>
                {EQUIPMENT_CATEGORY_LABEL[row.category]}
                {/* THE right-sizing dimension, shown where the comparison is made. A 52" and a
                    36" are different machines and the deck is what says so. */}
                {row.deckWidthInches === null ? null : (
                  <span className="tabular block text-xs text-ink-subtle">
                    {row.deckWidthInches}&#8243; deck
                  </span>
                )}
              </td>

              <td className={TD}>
                <Badge tone={EQUIPMENT_STATUS_TONE[row.status]}>
                  {EQUIPMENT_STATUS_LABEL[row.status]}
                </Badge>
              </td>

              <td className={TD}>
                <CarrierCell row={row} />
              </td>

              <td className={TD}>
                <AssignedCell row={row} openAssignments={openAssignments} />
              </td>

              <td className={`${TD} text-ink-muted`}>
                {/* A truck or a trailer belongs to no division and that is correct — the column is
                    nullable for exactly that reason. An em dash, not "None". */}
                {row.divisionName ?? <span aria-hidden="true">—</span>}
              </td>

              <td className={`${TD} tabular text-right text-ink-muted`}>
                {/* A null price is "not recorded", never $0.00. The owner genuinely does not
                    remember what a six-year-old trimmer cost, and a zero would be summed into a
                    fleet-value total by the first person who writes one. */}
                {row.purchasePrice ?? <span aria-hidden="true">—</span>}
                {row.purchaseDate === null ? null : (
                  <span className="block text-xs text-ink-subtle">{row.purchaseDate}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The count line above the table, phrased in trade vocabulary rather than "5 results". */
export function EquipmentListSummary({
  rows,
  counts,
}: {
  rows: readonly EquipmentListRowWithMoney[]
  counts: EquipmentList['counts']
}) {
  const shown = rows.length
  return (
    // A polite live region: filtering is a navigation, so the new count is announced rather than
    // the reader having to go hunting for what changed.
    <p aria-live="polite" className="mt-3 text-sm text-ink-muted">
      <span className="tabular font-medium text-ink">{shown}</span>
      {shown === 1 ? ' machine' : ' machines'}
      {shown === counts.fleetTotal ? null : (
        <>
          {' of '}
          <span className="tabular">{counts.fleetTotal}</span>
        </>
      )}
      {/* IN THE SHOP IS THE ONE THE OFFICE NEEDS UNPROMPTED. Its consequence is a crew arriving
          at a property without the machine the job needs, so it is called out in the summary
          rather than left to be noticed in a badge halfway down the table. */}
      {counts.inRepair > 0 ? (
        <>
          <span aria-hidden="true"> · </span>
          <span className="font-medium text-danger-ink">{counts.inRepair} in the shop</span>
        </>
      ) : null}
    </p>
  )
}
