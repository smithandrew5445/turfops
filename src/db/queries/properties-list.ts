import 'server-only'

import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { properties } from '@/db/schema/properties'
import { visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'
import { businessLocalDate, formatDate, formatWeekday, parseCalendarDate } from '@/lib/datetime'
import {
  CREW_TONES,
  type CrewTone,
  type PropertyList,
  type PropertyListCounts,
  type PropertyListCrew,
  type PropertyListFilters,
  type PropertyListRow,
  type PropertyView,
} from '@/components/office/property-list-view-model'

import type { Viewer } from './viewer'

// THE MASTER ADDRESS LIST — the office's book of business (Slice 2, docs/roadmap.md).
//
// One row per property: where it is, whose account it belongs to, whether that account is on hold,
// and when a crew is next there. It is also the only way into the property record without knowing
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

// Each enum restates a view-model union, because Zod needs a runtime array and the contract is types
// only. The duplication is checked: `parsePropertyListFilters` fails to compile if they drift.
const propertyView = z.enum(['serviced', 'hold', 'former'])
const listSort = z.enum(['address', 'customer', 'next'])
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
 * `?view=a&view=b` yields an array, and `?view` yields ''. Both are trivially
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
 * than the default sort. Nothing from the URL reaches SQL at all: the search, the view and the crew are applied in memory.
 *
 * A search clears the view and the crew. Someone typing an address wants to know whether we have it,
 * and "no match" because it sits under another tab is the wrong answer (TURF-086).
 */
export function parsePropertyListFilters(
  searchParams: Record<string, unknown> = {},
): PropertyListFilters {
  const q = capped(firstParam(searchParams.q))
  return {
    q,
    view: q === null ? propertyView.catch('serviced').parse(firstParam(searchParams.view)) : 'serviced',
    crew: q === null ? capped(firstParam(searchParams.crew)) : null,
    sort: listSort.catch('address').parse(firstParam(searchParams.sort)),
    dir: sortDirection.catch('asc').parse(firstParam(searchParams.dir)),
  }
}

/** Free text from the URL, or null when absent or absurdly long. */
function capped(value: string | undefined): string | null {
  return value !== undefined && value.length <= 80 ? value : null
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

/** A property row as it leaves SQL, before its visits are attached. */
export type PropertyListDbRow = Omit<
  PropertyListRow,
  'crew' | 'nextVisitLabel' | 'nextVisitDate' | 'lastVisitLabel'
>

/** One property's next booked or last completed visit. The crew is null when none is assigned. */
export type PropertyVisitDbRow = {
  propertyId: string
  scheduledDate: string
  crewName: string | null
}

// ---------------------------------------------------------------------------
// Assembly: pure, so every derivation is testable without a connection
// ---------------------------------------------------------------------------

const IN_VIEW: Record<PropertyView, (row: PropertyListDbRow) => boolean> = {
  serviced: (row) => row.isActive && row.customerStatus !== 'inactive',
  hold: (row) => row.customerStatus === 'suspended',
  former: (row) => !row.isActive || row.customerStatus === 'inactive',
}

/** Every word must appear somewhere, in any order, so "market dental" finds the dentist on Market Sq. */
function matchesSearch(row: PropertyListDbRow, q: string): boolean {
  const haystack = [row.addressLine1, row.addressLine2, row.label, row.city, row.postalCode, row.customerName]
    .join(' ')
    .toLowerCase()
  return q.toLowerCase().split(/\s+/).every((word) => haystack.includes(word))
}

/** "1418 Kestrel Ridge Ln" as street then number: people look for a street, not for a house number. */
function streetKey(addressLine1: string): { street: string; number: number } {
  const match = /^(\d+)\S*\s+(.*)$/.exec(addressLine1)
  return match === null
    ? { street: addressLine1, number: 0 }
    : { street: match[2] ?? '', number: Number(match[1]) }
}

function compareAddress(a: PropertyListRow, b: PropertyListRow): number {
  const [left, right] = [streetKey(a.addressLine1), streetKey(b.addressLine1)]
  return (
    a.city.localeCompare(b.city) ||
    left.street.localeCompare(right.street) ||
    left.number - right.number ||
    // Two units can share an address line, so the id keeps them from swapping between page loads.
    a.id.localeCompare(b.id)
  )
}

function compareRows(filters: PropertyListFilters) {
  const direction = filters.dir === 'desc' ? -1 : 1
  return (a: PropertyListRow, b: PropertyListRow): number => {
    if (filters.sort === 'customer') {
      return a.customerName.localeCompare(b.customerName) * direction || compareAddress(a, b)
    }
    if (filters.sort === 'next') {
      // Nothing booked sorts LAST in both directions: it is the absence of a date, not a late one.
      if (a.nextVisitDate === null || b.nextVisitDate === null) {
        return Number(a.nextVisitDate === null) - Number(b.nextVisitDate === null) || compareAddress(a, b)
      }
      return a.nextVisitDate.localeCompare(b.nextVisitDate) * direction || compareAddress(a, b)
    }
    return compareAddress(a, b) * direction
  }
}

function nextVisitLabel(date: string, today: string): string {
  if (date === today) return 'Today'
  const day = parseCalendarDate(date)
  // The year only when it differs, or "Monday, Mar 2" in December could mean either one.
  return date.slice(0, 4) === today.slice(0, 4) ? formatWeekday(day) : formatDate(day)
}

function lastVisitLabel(date: string, today: string): string {
  return date === today ? 'Done today' : `Last there ${formatDate(parseCalendarDate(date))}`
}

/**
 * Attach visits, then search or filter, then sort. In memory on purpose: the book is a few hundred
 * rows at most (CLAUDE.md), and one pass keeps the tab counts and the rows from ever disagreeing.
 * If the list ever needs pages, the search and the sorts have to move into SQL first.
 */
export function assemblePropertyList(input: {
  book: readonly PropertyListDbRow[]
  nextVisits: readonly PropertyVisitDbRow[]
  lastVisits: readonly PropertyVisitDbRow[]
  filters: PropertyListFilters
  today: string
}): PropertyList {
  const { book, filters, today } = input
  const next = new Map(input.nextVisits.map((visit) => [visit.propertyId, visit]))
  const last = new Map(input.lastVisits.map((visit) => [visit.propertyId, visit]))

  const rows: PropertyListRow[] = book.map((row) => {
    const nextVisit = next.get(row.id)
    const lastVisit = last.get(row.id)
    // The booked visit decides even when nobody is on it: last month's crew is not who is coming.
    const crewName = (nextVisit ?? lastVisit)?.crewName ?? null
    return {
      ...row,
      nextVisitDate: nextVisit?.scheduledDate ?? null,
      nextVisitLabel: nextVisit === undefined ? null : nextVisitLabel(nextVisit.scheduledDate, today),
      lastVisitLabel: lastVisit === undefined ? null : lastVisitLabel(lastVisit.scheduledDate, today),
      crew: crewName === null ? null : { name: crewName, tone: crewToneFor(crewName) },
    }
  })

  const { q } = filters
  const inScope = rows.filter(q === null ? IN_VIEW[filters.view] : (row) => matchesSearch(row, q))

  const crewsByName = new Map<string, PropertyListCrew>()
  for (const { crew } of inScope) if (crew !== null) crewsByName.set(crew.name.toLowerCase(), crew)

  const wantedCrew = filters.crew?.toLowerCase() ?? null
  return {
    rows: inScope
      .filter((row) => wantedCrew === null || row.crew?.name.toLowerCase() === wantedCrew)
      .sort(compareRows(filters)),
    counts: {
      serviced: book.filter(IN_VIEW.serviced).length,
      hold: book.filter(IN_VIEW.hold).length,
      former: book.filter(IN_VIEW.former).length,
      bookTotal: book.length,
    },
    crews: [...crewsByName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    filters,
  }
}

// ---------------------------------------------------------------------------
// The query
// ---------------------------------------------------------------------------

/**
 * The master address list. Returns an empty list, never the whole book, for a viewer without
 * `property:read:list`.
 */
export async function getPropertyList(
  viewer: Viewer,
  filters: PropertyListFilters,
  today: string = businessLocalDate(),
): Promise<PropertyList> {
  const nothing = { book: [], nextVisits: [], lastVisits: [], filters, today }
  if (!can(viewer.role, 'property:read:list')) return assemblePropertyList(nothing)

  // Soft-deleted rows are excluded on both sides of the join: a live property under a deleted
  // customer is a data-repair job, not a row to route.
  const book = await db
    .select(LIST_COLUMNS)
    .from(properties)
    .innerJoin(customers, eq(properties.customerId, customers.id))
    .where(and(isNull(properties.deletedAt), isNull(customers.deletedAt)))

  // `inArray` on an empty list generates `in ()`, which Postgres rejects.
  if (book.length === 0) return assemblePropertyList(nothing)

  const ids = book.map((row) => row.id)
  const [nextVisits, lastVisits] = await Promise.all([
    getVisitPerProperty(ids, { kind: 'next', today }),
    getVisitPerProperty(ids, { kind: 'last' }),
  ])
  return assemblePropertyList({ book, nextVisits, lastVisits, filters, today })
}

/**
 * One visit per property: the earliest still to do from today on, or the latest completed.
 *
 * DISTINCT ON rather than min/max with a group-by, because the crew has to come from the winning row.
 * The crew join is LEFT: an unassigned visit must still win, not promote an older assigned one.
 */
async function getVisitPerProperty(
  propertyIds: readonly string[],
  which: { kind: 'next'; today: string } | { kind: 'last' },
): Promise<readonly PropertyVisitDbRow[]> {
  return db
    .selectDistinctOn([visits.propertyId], {
      propertyId: visits.propertyId,
      scheduledDate: visits.scheduledDate,
      crewName: crews.name,
    })
    .from(visits)
    .leftJoin(crews, eq(visits.crewId, crews.id))
    .where(
      and(
        inArray(visits.propertyId, [...propertyIds]),
        isNull(visits.deletedAt),
        which.kind === 'next'
          ? and(
              inArray(visits.status, ['scheduled', 'in_progress']),
              gte(visits.scheduledDate, which.today),
            )
          : eq(visits.status, 'complete'),
      ),
    )
    .orderBy(
      asc(visits.propertyId),
      which.kind === 'next' ? asc(visits.scheduledDate) : desc(visits.scheduledDate),
      // Two visits on one date are legal; the id makes the same one win every time.
      asc(visits.id),
    )
}
