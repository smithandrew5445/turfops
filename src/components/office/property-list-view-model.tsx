// THE PROP SHAPE THE MASTER ADDRESS LIST NEEDS (Slice 2).
//
// Declared component-side, and imported BY the query, for the same reason
// `property-view-model.ts` is: components may not import from `@/db/*` (eslint.config.mjs,
// ADR-0001), so the shared contract has to live on this side of that line. The query satisfies
// it; the table renders it; neither owns it alone.
//
// A `.tsx` file with no component in it is unusual and deliberate — this file is the only
// `property-list*` module both layers may import.

/**
 * The crew colour axis.
 *
 * DELIBERATELY THE SAME FIVE DESIGN TOKENS the badges already use, and deliberately NOT the
 * division colours from `toFieldDivision`. A division's colour is semantic — ice reads as snow.
 * A crew's colour is arbitrary by nature, because a crew is a user-typed label with no meaning
 * to look up, so this reuses the existing palette rather than inventing a sixth ramp. Every
 * tone here already ships a light and a dark variant that clears WCAG AA in both schemes
 * (src/app/globals.css), which a hand-picked crew palette would have to re-earn.
 */
export const CREW_TONES = ['complete', 'snow', 'landscape', 'skipped', 'idle'] as const

export type CrewTone = (typeof CREW_TONES)[number]

/**
 * Crew fills, one per tone. The tone KEYS are borrowed status names; the colours are not. A crew
 * used to wear the status ramp, so a crew hashed to `skipped` looked like skipped work.
 */
export const CREW_SWATCH: Record<CrewTone, string> = {
  complete: 'bg-crew-1',
  snow: 'bg-crew-2',
  landscape: 'bg-crew-3',
  skipped: 'bg-crew-4',
  idle: 'bg-crew-5',
}

/** The same five as borders, for work a crew has not finished. */
export const CREW_OUTLINE: Record<CrewTone, string> = {
  complete: 'border-crew-1',
  snow: 'border-crew-2',
  landscape: 'border-crew-3',
  skipped: 'border-crew-4',
  idle: 'border-crew-5',
}

export type PropertyListCrew = {
  /** The label exactly as recorded, so the filter round-trips and the office recognises it. */
  name: string
  tone: CrewTone
}

export type PropertyListRow = {
  id: string
  label: string | null
  addressLine1: string
  addressLine2: string | null
  city: string
  state: string
  postalCode: string
  propertyType: 'residential' | 'commercial' | 'industrial' | 'municipal'
  /** Rendered as an "Archived" marker, never by hiding the row. */
  isActive: boolean
  customerId: string
  customerName: string
  customerStatus: 'active' | 'suspended' | 'inactive'
  /** The next booked visit from today on, or null when nothing is booked. */
  nextVisitLabel: string | null
  /** ISO date behind the label, for sorting. */
  nextVisitDate: string | null
  /** The last COMPLETED visit as a phrase, shown when nothing is booked: "Done today". */
  lastVisitLabel: string | null
  /**
   * The crew on the next visit, else on the last completed one, else null.
   *
   * There is no `properties.crew_id` and there will not be one: crew is a property of the WORK,
   * not of the address (CLAUDE.md § Job costing — cross-crew help is recorded per visit, not
   * per property). Null is a real answer, rendered "Unassigned" rather than left blank.
   */
  crew: PropertyListCrew | null
}

// There is deliberately NO money field on a list row. An office screen may show money, but
// revenue per property is meaningless without a period ("this season" / "trailing 12 months"),
// and choosing one silently here would put a number on screen nobody can reconcile against the
// Slice 6 account roll-up. Whoever adds it: `formatMicros` renders exactly two decimals, which
// is right for an AMOUNT and wrong for a per-unit rate — that one is `formatRate`.

/**
 * Which part of the book is on screen. One choice, in the words an owner uses (TURF-088).
 *
 * It replaces two filters, account standing and service scope, which multiplied: the held account in
 * the demo was also archived, so the default scope hid it while the "Suspended" chip read 0 (TURF-086).
 *
 *   `serviced`: places we work, INCLUDING held ones, which are flagged rather than hidden.
 *   `hold`:     every property on a held account, whether or not we still service it.
 *   `former`:   places we no longer service, or whose account is closed.
 */
export type PropertyView = 'serviced' | 'hold' | 'former'

export type PropertyListFilters = {
  /** A search covers the WHOLE book, so it is never combined with a view or a crew. */
  q: string | null
  view: PropertyView
  /** Crew name as recorded, matched case-insensitively. */
  crew: string | null
  sort: 'address' | 'customer' | 'next'
  dir: 'asc' | 'desc'
}

export type PropertyListCounts = Record<PropertyView, number> & {
  /** Every property, ignoring filters: tells "no properties yet" from "nothing matched". */
  bookTotal: number
}

export type PropertyList = {
  rows: readonly PropertyListRow[]
  counts: PropertyListCounts
  /** The crews in the current view, taken before the crew filter so choosing one hides no other. */
  crews: readonly PropertyListCrew[]
  /** The filters actually applied, so the controls cannot disagree with the rows. */
  filters: PropertyListFilters
}

export type PropertyCityGroup = { city: string; rows: readonly PropertyListRow[] }

/** Consecutive rows in one city, for the address order. The query has already put them together. */
export function groupByCity(rows: readonly PropertyListRow[]): PropertyCityGroup[] {
  const groups: { city: string; rows: PropertyListRow[] }[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last?.city === row.city) last.rows.push(row)
    else groups.push({ city: row.city, rows: [row] })
  }
  return groups
}

/**
 * A link to this list with something changed. Defaults are left out, so the plain list has a clean URL.
 * Choosing a view or a crew leaves the search, because a search covers the whole book.
 */
export function propertyListHref(
  filters: PropertyListFilters,
  overrides: Partial<PropertyListFilters> = {},
): string {
  const browsing = overrides.view !== undefined || overrides.crew !== undefined
  const next = { ...filters, ...(browsing ? { q: null } : {}), ...overrides }
  const params = new URLSearchParams()
  if (next.q !== null) params.set('q', next.q)
  if (next.view !== 'serviced') params.set('view', next.view)
  if (next.crew !== null) params.set('crew', next.crew)
  if (next.sort !== 'address') params.set('sort', next.sort)
  if (next.dir !== 'asc') params.set('dir', next.dir)
  const query = params.toString()
  return query === '' ? '/properties' : `/properties?${query}`
}
