import 'server-only'

import { and, asc, desc, eq, inArray, isNull, ne, count, type SQL } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { properties } from '@/db/schema/properties'
import { visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'
import {
  CREW_TONES,
  type CrewTone,
  type PropertyList,
  type PropertyListCounts,
  type PropertyListCrew,
  type PropertyListFilters,
  type PropertyListRow,
} from '@/components/office/property-list-view-model'

import type { Viewer } from './viewer'

// THE MASTER ADDRESS LIST — the office's book of business (Slice 2, docs/roadmap.md).
//
// One row per property: where it is, whose account it belongs to, what state that account is
// in, and which crew has it. It is also the only way into the property record without knowing
// a UUID, which is why it exists before anything prettier.
//
// GATED ON `property:read:list`, which office holds and crew does not
// (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS). The caller authorizes and passes the
// resolved `Viewer` in; this module never reads a session (ADR-0002 — a query that fetched its
// own session would make the caller's guard optional, and an optional guard is a missing one).
// The permission is re-checked below anyway: defence in depth costs one comparison, and the
// failure direction is an empty list rather than the whole book.
//
// EXPLICIT COLUMN SELECTION, NO MONEY. A Server Component that renders a subset still
// serializes the whole object into the RSC payload (docs/security-baseline.md § 1), so the
// select lists exactly what the table draws. There is deliberately no revenue column here —
// see the note on PropertyListRow.

// ---------------------------------------------------------------------------
// Filters — a search param is hostile input
// ---------------------------------------------------------------------------

// TWO STATUS AXES, NAMED SEPARATELY, BECAUSE THEY ARE TWO QUESTIONS.
//
// The roadmap says "filterable by status" and there are two candidates: `customers.status`
// (active | suspended | inactive) and `properties.is_active`. They are not the same question
// and collapsing them into one control would answer neither:
//
//   `account`  — customer status. THE PRIMARY FILTER, and what "status" means in this slice:
//                Slice 2's headline item is suspended-for-non-payment, and the office question
//                the list has to answer is "which accounts must we not work?" A suspended
//                account's properties are still real, still routed, still on the list — they
//                are flagged, not hidden. Default `all`, because hiding suspended rows by
//                default would defeat the reason the filter exists.
//
//   `service`  — properties.is_active. NOT a status but a SCOPE: an inactive property is a
//                place we no longer service (sold, cancelled, seasonal-only shut off). It
//                belongs in the archive, not in the working list, so this defaults to `active`.
//                A cancelled customer keeps their account row for invoice history, so
//                filtering on the account alone would leave dead addresses in the route book.
//
// One customer can be `active` while one of their six properties is `is_active = false`. That
// row is exactly the case a single merged control would get wrong.
// The enums restate the view model's unions rather than deriving from them, because a Zod enum
// needs a runtime array and the contract is types only. That duplication is checked, not
// trusted: `parsePropertyListFilters` returns `PropertyListFilters`, so adding a member here
// without adding it there — or vice versa — fails to compile at that return.
const accountFilter = z.enum(['all', 'active', 'suspended', 'inactive'])
const serviceFilter = z.enum(['active', 'inactive', 'all'])
const listSort = z.enum(['address', 'customer', 'crew'])
const sortDirection = z.enum(['asc', 'desc'])

export type {
  PropertyList,
  PropertyListCounts,
  PropertyListCrew,
  PropertyListFilters,
  PropertyListRow,
  CrewTone,
}

/**
 * A URL search param, narrowed to one string.
 *
 * `?account=a&account=b` yields an array, and `?account` yields ''. Both are trivially
 * craftable and neither is a value, so both become `undefined` and take the default.
 */
function firstParam(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * PARSE, DON'T TRUST. Every field falls back to its default rather than throwing, because a
 * hand-typed or stale URL is an ordinary event and a 500 on `?sort=nope` is a worse answer
 * than the default sort. The parsed values are the only thing that reaches the query — nothing
 * from the URL is interpolated into SQL, and `crew` is a bound equality parameter.
 *
 * `crew` is capped rather than checked against the known crews: it is free text on the visit
 * row until the crew table lands, so the only honest validation is "a plausible label". An
 * unknown crew yields an empty list, which is the correct answer to "show me Crew Z's
 * properties" when no visit names Crew Z.
 */
export function parsePropertyListFilters(
  searchParams: Record<string, unknown> = {},
): PropertyListFilters {
  const crewRaw = firstParam(searchParams.crew)
  return {
    account: accountFilter.catch('all').parse(firstParam(searchParams.account) ?? 'all'),
    service: serviceFilter.catch('active').parse(firstParam(searchParams.service) ?? 'active'),
    crew: crewRaw !== undefined && crewRaw.length <= 80 ? crewRaw : null,
    sort: listSort.catch('address').parse(firstParam(searchParams.sort) ?? 'address'),
    dir: sortDirection.catch('asc').parse(firstParam(searchParams.dir) ?? 'asc'),
  }
}

// ---------------------------------------------------------------------------
// Crew colour
// ---------------------------------------------------------------------------

// CREW COLOUR IS A DIFFERENT AXIS FROM DIVISION COLOUR, and deliberately derived here rather
// than borrowed from `toFieldDivision` in visits.ts. That function answers "is this snow or
// lawncare"; a division has four members, fixed names, and a semantic colour (ice = snow).
// A crew is an arbitrary user-typed label ("Crew A", "Mike + Dev") with no semantics at all,
// so there is nothing to look up — only something to allocate.
//
// STABILITY IS THE WHOLE REQUIREMENT. The obvious implementation — sort the crews present and
// index into a palette — recolours every crew the moment a new one appears or an old one has
// no visits this week, which makes the colour worthless as a thing to learn. So the colour is
// a pure function of the NORMALIZED CREW NAME and nothing else: same label, same swatch,
// forever, on every screen and every page load, regardless of who else is in the list.
//
// The trade-off accepted: two crews can collide on one tone. With five tones and the two or
// three crews this business runs, that is remote; and because the crew NAME is always rendered
// beside the swatch, a collision costs a glance rather than a mistake. Colour is never the only
// carrier of meaning (docs/standards.md § Accessibility) — the swatch has a text label and the
// column has a real header.
//
// The tone list itself lives with the swatch classes in property-list-view-model.tsx, because a
// tone with no class to render it is not a tone.

/**
 * FNV-1a over the normalized label. Chosen because it is a few lines, dependency-free and
 * deterministic across processes — `String.prototype.hashCode` does not exist, and anything
 * seeded or random would break the one property that matters.
 */
function hashLabel(label: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < label.length; i += 1) {
    hash ^= label.charCodeAt(i)
    // Multiply by the FNV prime in 32-bit space. Math.imul, not `*`, because a plain multiply
    // exceeds 2^53 and silently loses the low bits the hash depends on.
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * The tone for a crew label. Case- and whitespace-insensitive, so "crew a" and "Crew A" —
 * both reachable through free-text entry — are one crew wearing one colour.
 */
export function crewToneFor(crewName: string): CrewTone {
  const normalized = crewName.trim().toLowerCase().replace(/\s+/g, ' ')
  // Non-empty by construction: CREW_TONES is a non-empty literal tuple, so the modulo always
  // lands on a member. Indexed with a fallback rather than `!` (docs/standards.md).
  return CREW_TONES[hashLabel(normalized) % CREW_TONES.length] ?? 'idle'
}

// ---------------------------------------------------------------------------
// Row shape
// ---------------------------------------------------------------------------

// THE SELECT IS THE SECURITY BOUNDARY, and it is deliberately exactly the fields
// `PropertyListRow` declares — no money among them. A Server Component that renders a subset
// still serializes the whole object into the RSC payload (docs/security-baseline.md § 1), so an
// unrendered column is a shipped column.
const LIST_COLUMNS = {
  id: properties.id,
  label: properties.label,
  addressLine1: properties.addressLine1,
  addressLine2: properties.addressLine2,
  city: properties.city,
  state: properties.state,
  postalCode: properties.postalCode,
  propertyType: properties.type,
  isActive: properties.isActive,
  customerId: properties.customerId,
  customerName: customers.name,
  customerStatus: customers.status,
} as const

/** A property row as it leaves SQL, before the crew from the second statement is attached. */
export type PropertyListDbRow = Omit<PropertyListRow, 'crew'>

/** The winning visit per property, from the DISTINCT ON below. */
export type PropertyCrewDbRow = {
  propertyId: string
  assignedCrew: string
}

// ---------------------------------------------------------------------------
// Assembly — pure, so every derivation is testable without a connection
// ---------------------------------------------------------------------------

/**
 * Join the crew rows onto the property rows, then apply the crew filter and the crew sort.
 *
 * Kept separate from the SQL for two reasons. It is where the derivations live (tone, the
 * unassigned case, the sort's null handling), and those are exactly what a unit test needs to
 * reach without a database. And the crew sort CANNOT be a SQL sort: the crew arrives from a
 * second statement, so ordering by it in the first would order by a column that is not there.
 * At ~150 properties an in-memory sort is free; if this list ever needed pagination, the crew
 * would have to become a lateral join first — which is the signal that the scale changed.
 */
export function assemblePropertyList(input: {
  rows: readonly PropertyListDbRow[]
  crewRows: readonly PropertyCrewDbRow[]
  counts: PropertyListCounts
  filters: PropertyListFilters
}): PropertyList {
  const { rows, crewRows, counts, filters } = input

  const crewByProperty = new Map<string, PropertyListCrew>()
  for (const crewRow of crewRows) {
    const name = crewRow.assignedCrew.trim()
    if (name === '') continue
    crewByProperty.set(crewRow.propertyId, { name, tone: crewToneFor(name) })
  }

  const withCrew: PropertyListRow[] = rows.map((row) => ({
    ...row,
    crew: crewByProperty.get(row.id) ?? null,
  }))

  // The chips, from the pre-crew-filter set. Deduplicated on the NORMALIZED name so "Crew A"
  // and "crew a" are one chip, and presented with the first spelling seen.
  const crewChips = new Map<string, PropertyListCrew>()
  for (const row of withCrew) {
    if (row.crew === null) continue
    const key = row.crew.name.trim().toLowerCase()
    if (!crewChips.has(key)) crewChips.set(key, row.crew)
  }
  const crews = [...crewChips.values()].sort((a, b) => a.name.localeCompare(b.name))

  const filtered =
    filters.crew === null
      ? withCrew
      : withCrew.filter(
          (row) => row.crew !== null && row.crew.name.toLowerCase() === filters.crew?.toLowerCase(),
        )

  if (filters.sort !== 'crew') {
    return { rows: filtered, counts, crews, filters }
  }

  // Unassigned properties sort LAST in both directions. "No crew yet" is the absence of a
  // crew, not a crew whose name sorts before "Crew A", and a descending sort that opened with
  // a block of blanks would bury the thing the sort was for.
  const direction = filters.dir === 'desc' ? -1 : 1
  const sorted = [...filtered].sort((a, b) => {
    if (a.crew === null && b.crew === null) return 0
    if (a.crew === null) return 1
    if (b.crew === null) return -1
    const byCrew = a.crew.name.localeCompare(b.crew.name) * direction
    // The SQL already ordered by city then address, and Array.prototype.sort is stable, so an
    // equal comparison here preserves that — the secondary ordering does not need repeating.
    return byCrew
  })

  return { rows: sorted, counts, crews, filters }
}

// ---------------------------------------------------------------------------
// The query
// ---------------------------------------------------------------------------

function accountCondition(account: PropertyListFilters['account']): SQL | undefined {
  return account === 'all' ? undefined : eq(customers.status, account)
}

function serviceCondition(service: PropertyListFilters['service']): SQL | undefined {
  if (service === 'all') return undefined
  return eq(properties.isActive, service === 'active')
}

/**
 * The master address list.
 *
 * Returns an empty list — not a throw, and never the whole book — for a viewer without
 * `property:read:list`.
 */
export async function getPropertyList(
  viewer: Viewer,
  filters: PropertyListFilters,
): Promise<PropertyList> {
  const empty: PropertyList = {
    rows: [],
    counts: { total: 0, active: 0, suspended: 0, inactive: 0, bookTotal: 0 },
    crews: [],
    filters,
  }
  if (!can(viewer.role, 'property:read:list')) return empty

  // Soft-deleted rows are excluded on BOTH sides of the join, as everywhere else: a
  // soft-deleted customer's properties are not part of the book of business, and a live
  // property hanging off one is a data-repair job, not a row to route.
  const baseConditions = [isNull(properties.deletedAt), isNull(customers.deletedAt)]

  const rowConditions = [
    ...baseConditions,
    serviceCondition(filters.service),
    accountCondition(filters.account),
  ]

  // INDEX: leads on properties_address_idx (deleted_at, city, address_line1), which bedrock
  // added for exactly this query. The default sort is satisfied by the index; `is_active` and
  // the customer-status join are filters applied on top. See the report note on
  // properties_list_idx — a composite leading with (deleted_at, is_active) would let the
  // default view be a pure index scan, but properties is bedrock's table, not mine.
  const rows = await db
    .select(LIST_COLUMNS)
    .from(properties)
    .innerJoin(customers, eq(properties.customerId, customers.id))
    .where(and(...rowConditions))
    .orderBy(...listOrderBy(filters))

  // ONE grouped statement for every count the screen needs, cut by BOTH axes.
  //
  // Grouped by (status, is_active) over the UNFILTERED book rather than the current scope,
  // because the page has to tell two situations apart that a scope-limited count cannot:
  // "there are no properties yet" wants the action that fills the list, and "your filters
  // matched nothing" wants a way back out. A count of the filtered set is 0 for both.
  const countRows = await db
    .select({
      status: customers.status,
      isActive: properties.isActive,
      rowCount: count(properties.id),
    })
    .from(properties)
    .innerJoin(customers, eq(properties.customerId, customers.id))
    .where(and(...baseConditions))
    .groupBy(customers.status, properties.isActive)

  const counts: PropertyListCounts = {
    total: 0,
    active: 0,
    suspended: 0,
    inactive: 0,
    bookTotal: 0,
  }
  for (const row of countRows) {
    // count(*) arrives from the driver as a string; a property count fits in an int many
    // times over.
    const n = Number(row.rowCount)
    counts.bookTotal += n
    // The per-status chips describe the CURRENT service scope, so clicking "Archived" recounts
    // them — but they are deliberately not narrowed by the account filter, or clicking
    // "Suspended" would zero the other three chips and strand the operator.
    if (filters.service === 'all' || row.isActive === (filters.service === 'active')) {
      counts[row.status] += n
      counts.total += n
    }
  }

  return assemblePropertyList({
    rows,
    crewRows: await getCrewByProperty(rows.map((row) => row.id)),
    counts,
    filters,
  })
}

function listOrderBy(filters: PropertyListFilters) {
  const dir = filters.dir === 'desc' ? desc : asc

  // `crew` is sorted in memory (see assemblePropertyList), so it falls through to the address
  // ordering here — which then survives as the stable secondary ordering.
  if (filters.sort === 'customer') {
    return [dir(customers.name), asc(properties.city), asc(properties.addressLine1), asc(properties.id)]
  }
  return [
    dir(properties.city),
    dir(properties.addressLine1),
    // Two properties can share an address line (unit A and unit B of a duplex, distinguished
    // only by `label`), so the id is the final tiebreak. Without it the two swap places
    // between page loads and the operator loses their place in a 150-row table.
    asc(properties.id),
  ]
}

/**
 * The crew currently holding each property: the crew on its latest-dated non-canceled visit.
 *
 * DISTINCT ON, not a group-by with a max: we need the assigned_crew FROM the winning row, and
 * a `max(scheduled_date)` group-by cannot carry a non-aggregated column along with it. The
 * ordering is the definition — latest scheduled_date wins, so a property with work booked for
 * next Tuesday shows next Tuesday's crew rather than last week's, which is what the office
 * means by "who has this address".
 *
 * Leads on visits_property_date_idx (property_id, deleted_at, scheduled_date desc) — the index
 * bedrock added for the property activity feed serves this unchanged, DISTINCT ON included.
 */
async function getCrewByProperty(
  propertyIds: readonly string[],
): Promise<readonly PropertyCrewDbRow[]> {
  // `inArray` with an empty list generates `in ()`, which is a syntax error in Postgres. An
  // empty page is a legitimate state (every property archived, or a crew filter with no hits),
  // so it must not be a 500.
  if (propertyIds.length === 0) return []

  // The crew NAME comes off the joined `crews` row, not off `visits.assigned_crew` (TURF-031).
  // A LEFT join, deliberately: a visit with no crew booked must still win the DISTINCT ON and
  // resolve to "Unassigned", exactly as before. An inner join would silently promote an OLDER
  // assigned visit into the winning slot — which is the behaviour the `where assigned_crew is not
  // null` note below already rejected once, reintroduced through the join instead of the filter.
  return db
    .selectDistinctOn([visits.propertyId], {
      propertyId: visits.propertyId,
      assignedCrew: crews.name,
    })
    .from(visits)
    .leftJoin(crews, eq(visits.crewId, crews.id))
    .where(
      and(
        inArray(visits.propertyId, [...propertyIds]),
        isNull(visits.deletedAt),
        // A canceled visit assigns nobody. Colouring a property by the crew who was booked for
        // work that never happened is worse than showing it unassigned.
        ne(visits.status, 'canceled'),
      ),
    )
    // DISTINCT ON requires the distinct expression to lead the ORDER BY. `id` last so a
    // property with two visits on one date (a `duplicate` cancel reason makes that legal)
    // resolves the same way every time instead of shuffling.
    .orderBy(asc(visits.propertyId), desc(visits.scheduledDate), asc(visits.id))
    .then((crewRows) =>
      // `assigned_crew` is nullable, and a null crew is the same fact as no visit at all —
      // dropped here so the row falls through to "Unassigned" rather than carrying a crew
      // named "null". Filtered after the query rather than in the WHERE deliberately: a
      // property whose latest visit is unassigned should read as unassigned, not inherit the
      // crew from an older visit that a `where assigned_crew is not null` would promote.
      crewRows.flatMap((row) =>
        row.assignedCrew === null ? [] : [{ propertyId: row.propertyId, assignedCrew: row.assignedCrew }],
      ),
    )
}
