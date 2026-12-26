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
  /**
   * The crew that most recently had this property, or null when no visit names one.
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

/** The status filter's two axes. Parsed from the URL; see the query module's long note. */
export type PropertyListFilters = {
  /** `customers.status` — the account's standing. THE status filter for this slice. */
  account: 'all' | 'active' | 'suspended' | 'inactive'
  /** `properties.is_active` — a scope, not a status: do we still service this address? */
  service: 'active' | 'inactive' | 'all'
  /** Exact crew label as recorded on `visits.assigned_crew`. */
  crew: string | null
  sort: 'address' | 'customer' | 'crew'
  dir: 'asc' | 'desc'
}

export type PropertyListCounts = {
  /** Rows in the current SERVICE scope, before the account filter — the chips' denominator. */
  total: number
  active: number
  suspended: number
  inactive: number
  /**
   * Every property in the book, ignoring BOTH filters.
   *
   * Its one job is to let the screen tell "no properties yet" (which wants the action that
   * fills the list) apart from "your filters matched nothing" (which wants a way back out).
   * A count of the filtered set is 0 for both, and one message would be wrong for one of them.
   */
  bookTotal: number
}

export type PropertyList = {
  rows: readonly PropertyListRow[]
  counts: PropertyListCounts
  /**
   * The crews present in the current status scope, for the crew filter.
   *
   * Derived BEFORE the crew filter is applied, for the same reason
   * `getDivisionsWithWorkOnDate` is separate from the route query: chips computed from an
   * already-filtered result set vanish the moment one is clicked.
   */
  crews: readonly PropertyListCrew[]
  /** The filters actually applied, so the controls cannot disagree with the rows. */
  filters: PropertyListFilters
}
