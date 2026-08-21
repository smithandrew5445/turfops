import 'server-only'

import { and, asc, count, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db/client'
import { divisions } from '@/db/schema/divisions'
import { equipment } from '@/db/schema/equipment'
import { can } from '@/lib/auth'
import { formatMicros } from '@/lib/money'
import {
  CARRIER_CATEGORIES,
  EQUIPMENT_CATEGORY_GROUPS,
  categoriesForGroupSlug,
  groupSlug,
  type CarrierOption,
  type EquipmentCategory,
  type EquipmentFormValues,
  type EquipmentList,
  type EquipmentListCounts,
  type EquipmentListFilters,
  type EquipmentListRowWithMoney,
} from '@/components/office/equipment-list-view-model'

import type { Viewer } from './viewer'

// THE FLEET LIST — the equipment record the app has had a schema for and no reader
// (Slice 2, TURF-032).
//
// One row per machine: what it is, what state it is in, what it rides on, and what it cost. The
// tables have been written once by the seed and read by nothing since migration 0002 shipped,
// which meant the equipment right-sizing payoff was reachable only by hand-typed SQL.
//
// GATED ON `equipment:read:list`, which office holds and crew does not
// (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS). The caller authorizes and passes the
// resolved `Viewer` in; this module never reads a session (ADR-0002 — a query that fetched its
// own session would make the caller's guard optional, and an optional guard is a missing one).
// The permission is re-checked below anyway: defence in depth costs one comparison, and the
// failure direction is an empty list rather than the whole fleet plus its purchase prices.
//
// EXPLICIT COLUMN SELECTION. A Server Component that renders a subset still serializes the whole
// object into the RSC payload (docs/security-baseline.md § 1), so the select lists exactly what
// the table draws — and `purchase_price_micros` is in that list only because this surface is
// office-only by permission, not by layout.

// ---------------------------------------------------------------------------
// Filters — a search param is hostile input
// ---------------------------------------------------------------------------

/**
 * THE DEFAULT IS `fleet`, MEANING active + in_repair. This is judgement call 2 from the ticket
 * brief, and the reasoning is the same shape as `service` on the property list.
 *
 * `sold` and `retired` machines must remain joinable forever — `crew_equipment_assignments`
 * references them with `on delete restrict`, and the whole right-sizing comparison is a query
 * over machines the business may no longer own. That is a requirement on the DATA, not on the
 * default view. A fleet list that opens with every machine ever owned is noise by year three,
 * and it is already noise today: the seed's sold leaf loader is not part of this fleet, so
 * showing it in the default list would make the count wrong for the question "what do we run".
 *
 * `in_repair` is INSIDE the default rather than beside it, and that is the load-bearing half.
 * A machine in the shop is still part of the fleet, it is still assigned to a crew, and it is
 * the row the office looks at most often in July (the schema's own note). Defaulting to `active`
 * alone would hide exactly the machine somebody is looking for.
 *
 * Every state is reachable as an explicit filter, plus `all`, so nothing is unreachable — a
 * disposal record the operator cannot find is a disposal record they will re-enter.
 */
const statusFilter = z.enum(['fleet', 'active', 'in_repair', 'sold', 'retired', 'all'])
const listSort = z.enum(['category', 'name', 'status'])
const sortDirection = z.enum(['asc', 'desc'])

/** A URL search param, narrowed to one string. Same helper as the property list, and same
 *  reasoning: `?status=a&status=b` yields an array and `?status` yields '', neither of which is
 *  a value, so both fall through to the default. */
function firstParam(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * PARSE, DON'T TRUST. Every field falls back to its default with `.catch()` rather than throwing,
 * because a hand-typed or stale bookmarked URL is an ordinary event and a 500 on `?sort=nope` is
 * a worse answer than the default sort.
 *
 * `group` is checked against the KNOWN group slugs rather than length-capped, which is the
 * opposite of how `crew` is handled on the property list — and the difference is real. A crew is
 * free text on a visit row, so "a plausible label" is the only honest validation and an unknown
 * crew correctly yields an empty list. A category group is a closed set defined in this codebase,
 * so an unknown slug is not a legitimate query at all and silently returning nothing would look
 * like an empty fleet. It falls back to "all groups" instead.
 */
export function parseEquipmentListFilters(
  searchParams: Record<string, unknown> = {},
): EquipmentListFilters {
  const groupRaw = firstParam(searchParams.group)
  return {
    status: statusFilter.catch('fleet').parse(firstParam(searchParams.status) ?? 'fleet'),
    group:
      groupRaw !== undefined && categoriesForGroupSlug(groupRaw) !== null ? groupRaw : null,
    sort: listSort.catch('category').parse(firstParam(searchParams.sort) ?? 'category'),
    dir: sortDirection.catch('asc').parse(firstParam(searchParams.dir) ?? 'asc'),
  }
}

// ---------------------------------------------------------------------------
// The select
// ---------------------------------------------------------------------------

// A self-join alias, so one statement carries both the machine and the machine it rides on.
// Aliased rather than resolved in a second pass: the hierarchy is one level deep by design (the
// schema's note), so this is a single left join and not a recursive walk.
const carrier = sql`carrier`

/**
 * THE SELECT IS THE SECURITY BOUNDARY. Exactly the fields `EquipmentListRowWithMoney` declares.
 *
 * `purchase_price_micros` IS selected, which is the one place this file diverges from the
 * property list — and it is deliberate rather than an oversight. Equipment carries a purchase
 * price the owner genuinely has (ADR-0014 kept it for exactly that reason), and every reader of
 * this query is gated on `equipment:read:list`, which crew cannot hold. There is no crew-facing
 * equipment surface in this ticket at all; when TURF-033 adds one, it needs its own query with
 * this column absent from the select, not a `stripRestrictedFields` pass over this one.
 */
const LIST_COLUMNS = {
  id: equipment.id,
  name: equipment.name,
  category: equipment.category,
  status: equipment.status,
  make: equipment.make,
  model: equipment.model,
  year: equipment.year,
  deckWidthInches: equipment.deckWidthInches,
  purchasePriceMicros: equipment.purchasePriceMicros,
  purchaseDate: equipment.purchaseDate,
  divisionName: divisions.name,
  carrierId: sql<string | null>`carrier.id`,
  carrierName: sql<string | null>`carrier.name`,
  carrierCategory: sql<EquipmentCategory | null>`carrier.category`,
} as const

function statusCondition(status: EquipmentListFilters['status']): SQL | undefined {
  if (status === 'all') return undefined
  // `fleet` is the two states that make up what the business currently runs. Expressed as an
  // inArray rather than `ne(status, 'sold') and ne(status, 'retired')` so a fifth state added to
  // the enum later is EXCLUDED from the default view until somebody decides it belongs — a new
  // state silently appearing in the fleet count is the failure direction to avoid.
  if (status === 'fleet') return inArray(equipment.status, ['active', 'in_repair'])
  return eq(equipment.status, status)
}

function groupCondition(group: string | null): SQL | undefined {
  if (group === null) return undefined
  const categories = categoriesForGroupSlug(group)
  // `parseEquipmentListFilters` already rejected an unknown slug, so this is unreachable through
  // the route. Checked anyway because this function is exported-adjacent and a future caller
  // passing a raw string must not generate `in ()`, which is a Postgres syntax error.
  if (categories === null || categories.length === 0) return undefined
  return inArray(equipment.category, [...categories])
}

function listOrderBy(filters: EquipmentListFilters) {
  const dir = filters.dir === 'desc' ? desc : asc

  if (filters.sort === 'name') return [dir(equipment.name), asc(equipment.id)]
  if (filters.sort === 'status') {
    // Status then category then name: sorting by status alone would leave the machines within a
    // state in whatever order the heap gave them, which changes between page loads and loses the
    // operator's place.
    return [dir(equipment.status), asc(equipment.category), asc(equipment.name), asc(equipment.id)]
  }
  // The default. `category` is a pgEnum, so Postgres orders it by DECLARATION POSITION rather
  // than alphabetically — which is the whole reason the schema's enum order is what it is. The
  // result reads mowing, lawn gear, snow, carriers, other, in operator groups.
  return [dir(equipment.category), asc(equipment.name), asc(equipment.id)]
}

// ---------------------------------------------------------------------------
// The query
// ---------------------------------------------------------------------------

const EMPTY_COUNTS: EquipmentListCounts = {
  shown: 0,
  active: 0,
  inRepair: 0,
  sold: 0,
  retired: 0,
  fleetTotal: 0,
}

/**
 * The fleet list.
 *
 * Returns an empty list — not a throw, and never the fleet with its prices — for a viewer
 * without `equipment:read:list`.
 */
export async function getEquipmentList(
  viewer: Viewer,
  filters: EquipmentListFilters,
): Promise<EquipmentList> {
  if (!can(viewer.role, 'equipment:read:list')) {
    return { rows: [], counts: EMPTY_COUNTS, filters }
  }

  // INDEX: `equipment_list_idx` is (deleted_at, status, category, name), which bedrock added for
  // exactly this statement — the WHERE and the default ORDER BY are its four columns in order.
  //
  // HONESTLY REPORTED: at 16 rows the planner picks `equipment_name_unique_ci` and sorts, which
  // is correct of it — a whole-table read of 16 rows beats any index. Verified with EXPLAIN
  // against the real database. The composite earns its keep at a few hundred rows, which is
  // where this table lands after a decade, and the shape of the query is what matters now.
  //
  // The carrier self-join is `left` and additionally filtered on the carrier's own
  // `deleted_at is null`: a soft-deleted carrier row is a mistaken entry, and inheriting its name
  // into the list would show a machine riding on something that is not in the fleet. The
  // condition sits in the JOIN rather than the WHERE deliberately — in the WHERE it would drop
  // the ATTACHMENT too, which is a real machine.
  const rows = await db
    .select(LIST_COLUMNS)
    .from(equipment)
    .leftJoin(divisions, eq(equipment.divisionId, divisions.id))
    .leftJoin(
      sql`${equipment} as carrier`,
      sql`carrier.id = ${equipment.parentEquipmentId} and carrier.deleted_at is null`,
    )
    .where(
      and(
        isNull(equipment.deletedAt),
        statusCondition(filters.status),
        groupCondition(filters.group),
      ),
    )
    .orderBy(...listOrderBy(filters))

  // ONE grouped statement for every status chip, over the UNFILTERED fleet rather than the
  // current scope — for the same reason the property list does it: the page has to tell "no
  // equipment yet" (which wants the action that fills the list) apart from "your filters matched
  // nothing" (which wants a way back out), and a count of the filtered set is 0 for both.
  const countRows = await db
    .select({ status: equipment.status, rowCount: count(equipment.id) })
    .from(equipment)
    .where(isNull(equipment.deletedAt))
    .groupBy(equipment.status)

  const counts: EquipmentListCounts = { ...EMPTY_COUNTS }
  for (const row of countRows) {
    // count(*) arrives from the driver as a string; a fleet count fits in an int many times over.
    const n = Number(row.rowCount)
    counts.fleetTotal += n
    if (row.status === 'active') counts.active += n
    if (row.status === 'in_repair') counts.inRepair += n
    if (row.status === 'sold') counts.sold += n
    if (row.status === 'retired') counts.retired += n
  }
  counts.shown = rows.length

  const attachmentCounts = await getAttachmentCounts(rows.map((row) => row.id))

  return {
    rows: rows.map((row) => toListRow(row, attachmentCounts)),
    counts,
    filters,
  }
}

/** A DB row as `LIST_COLUMNS` yields it. Named so the pure mapper below is testable. */
export type EquipmentListDbRow = {
  id: string
  name: string
  category: EquipmentCategory
  status: 'active' | 'in_repair' | 'sold' | 'retired'
  make: string | null
  model: string | null
  year: number | null
  deckWidthInches: number | null
  purchasePriceMicros: bigint | null
  purchaseDate: string | null
  divisionName: string | null
  carrierId: string | null
  carrierName: string | null
  carrierCategory: EquipmentCategory | null
}

/**
 * A DB row into the shape the table renders. Pure, so every derivation is testable without a
 * connection.
 *
 * MONEY IS FORMATTED HERE, on the server, and crosses the boundary as a string. Two reasons and
 * both are hard: a `bigint` cannot be serialized into an RSC payload at all (it throws), and
 * `formatMicros` staying the single renderer of an amount is what keeps two screens from
 * disagreeing about what $13,850 looks like.
 *
 * A null price stays NULL rather than becoming '$0.00'. The owner genuinely does not remember
 * what a six-year-old trimmer cost (the column is nullable for that reason), and a zero would be
 * averaged into a fleet-value total by the first person who writes one.
 */
export function toListRow(
  row: EquipmentListDbRow,
  attachmentCounts: ReadonlyMap<string, number>,
): EquipmentListRowWithMoney {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    status: row.status,
    make: row.make,
    model: row.model,
    year: row.year,
    deckWidthInches: row.deckWidthInches,
    divisionName: row.divisionName,
    // A carrier is present only when all three columns arrived — the left join yields all-null
    // for a free-standing machine, and a partial row would mean the join condition changed.
    carrier:
      row.carrierId !== null && row.carrierName !== null && row.carrierCategory !== null
        ? { id: row.carrierId, name: row.carrierName, category: row.carrierCategory }
        : null,
    attachmentCount: attachmentCounts.get(row.id) ?? 0,
    purchasePrice: row.purchasePriceMicros === null ? null : formatMicros(row.purchasePriceMicros),
    purchaseDate: row.purchaseDate,
  }
}

/**
 * How many live machines point at each of these ids.
 *
 * One grouped statement rather than a correlated subquery per row: the subquery form is what the
 * naive version of this screen does, and at 16 rows it is invisible while at 300 it is 300
 * index scans. Leads on `equipment_parent_idx` (parent_equipment_id, deleted_at), partial on
 * `parent_equipment_id is not null` — which is exactly this query, because a row with a null
 * parent can never contribute to a count keyed by parent.
 */
async function getAttachmentCounts(ids: readonly string[]): Promise<ReadonlyMap<string, number>> {
  // `inArray` with an empty list generates `in ()`, a Postgres syntax error. An empty fleet is a
  // legitimate state, so it must not be a 500.
  if (ids.length === 0) return new Map()

  const rows = await db
    .select({ parentId: equipment.parentEquipmentId, rowCount: count(equipment.id) })
    .from(equipment)
    .where(and(inArray(equipment.parentEquipmentId, [...ids]), isNull(equipment.deletedAt)))
    .groupBy(equipment.parentEquipmentId)

  const counts = new Map<string, number>()
  for (const row of rows) {
    if (row.parentId === null) continue
    counts.set(row.parentId, Number(row.rowCount))
  }
  return counts
}

// ---------------------------------------------------------------------------
// The form's data
// ---------------------------------------------------------------------------

/**
 * THE CARRIER OPTIONS — judgement call 3, decided as "carriers only, enforced in both layers".
 *
 * The picker offers trucks, trailers and skid steers, and nothing else. A truck and a trailer
 * are the things gear rides on; a trimmer is not, and a form that lets someone mount Truck 2 on
 * the Stihl trimmer produces a fleet record that is nonsense in a way no constraint catches —
 * the DB check stops the one-step self-cycle and explicitly nothing more (the schema says so).
 *
 * Filtering by CATEGORY rather than leaving it open, because the category set that can carry
 * something is a fact about the trade rather than a preference: the schema's own comment names
 * carriers as "the things everything else rides on, and therefore the things that get assigned to
 * a crew". Enforcing it also makes the longer-cycle gap unreachable in practice — A → B → A needs
 * two carriers pointing at each other, and a carrier's own parent is the one case this picker
 * still permits, so `assertNoCarrierCycle` in the action closes it rather than the UI.
 *
 * `sold` and `retired` carriers are excluded: mounting this year's plow on the truck we sold is
 * always a mistake. `in_repair` is INCLUDED — a truck in the shop still has its plow bolted to
 * it, and that is the state the office most needs to see.
 */
export async function getCarrierOptions(
  viewer: Viewer,
  excludeId: string | null = null,
): Promise<readonly CarrierOption[]> {
  if (!can(viewer.role, 'equipment:read:list')) return []

  const conditions = [
    isNull(equipment.deletedAt),
    inArray(equipment.category, [...CARRIER_CATEGORIES]),
    inArray(equipment.status, ['active', 'in_repair']),
  ]
  // THE FORM MUST NOT OFFER THE MACHINE BEING EDITED AS ITS OWN CARRIER — the ticket's own
  // acceptance criterion. The DB check `equipment_no_self_parent` is the backstop; this is the
  // UI half, so the operator never sees the option rather than being told off for taking it.
  if (excludeId !== null) conditions.push(ne(equipment.id, excludeId))

  return db
    .select({ id: equipment.id, name: equipment.name, category: equipment.category })
    .from(equipment)
    .where(and(...conditions))
    .orderBy(asc(equipment.category), asc(equipment.name))
}

/** The divisions a machine may belong to. Nullable on the column — a pickup belongs to no
 *  division — so the form offers a real "None" option rather than defaulting to Lawncare. */
export async function getDivisionOptions(
  viewer: Viewer,
): Promise<readonly { id: string; name: string }[]> {
  if (!can(viewer.role, 'equipment:read:list')) return []
  return db
    .select({ id: divisions.id, name: divisions.name })
    .from(divisions)
    // `is_active`, not a soft delete: divisions are referenced by every visit and are RETIRED
    // rather than deleted (src/db/schema/divisions.ts). A retired division must not be offered on
    // a new machine, but a machine already pointing at one keeps that pointer — which is why this
    // filter is on the OPTIONS query and not on the list join.
    .where(eq(divisions.isActive, true))
    // Leads on `divisions_active_sort_idx` (is_active, sort_order, name), which is exactly this.
    .orderBy(asc(divisions.sortOrder), asc(divisions.name))
}

/**
 * One machine, as the edit form holds it: every value a string, because that is what an input
 * yields and round-tripping through a typed shape only to stringify it again invites a
 * formatting difference between the create and edit paths.
 *
 * Returns null for a missing, soft-deleted, or unauthorized row — indistinguishably, so a caller
 * cannot enumerate equipment ids and learn which exist.
 */
export async function getEquipmentForEdit(
  viewer: Viewer,
  equipmentId: string,
): Promise<EquipmentFormValues | null> {
  if (!can(viewer.role, 'equipment:read:list')) return null

  const rows = await db
    .select({
      id: equipment.id,
      name: equipment.name,
      category: equipment.category,
      status: equipment.status,
      parentEquipmentId: equipment.parentEquipmentId,
      divisionId: equipment.divisionId,
      make: equipment.make,
      model: equipment.model,
      year: equipment.year,
      serialNumber: equipment.serialNumber,
      deckWidthInches: equipment.deckWidthInches,
      purchasePriceMicros: equipment.purchasePriceMicros,
      purchaseDate: equipment.purchaseDate,
      notes: equipment.notes,
    })
    .from(equipment)
    .where(and(eq(equipment.id, equipmentId), isNull(equipment.deletedAt)))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  return {
    id: row.id,
    name: row.name,
    category: row.category,
    status: row.status,
    parentEquipmentId: row.parentEquipmentId,
    divisionId: row.divisionId,
    make: row.make ?? '',
    model: row.model ?? '',
    year: row.year === null ? '' : String(row.year),
    serialNumber: row.serialNumber ?? '',
    deckWidthInches: row.deckWidthInches === null ? '' : String(row.deckWidthInches),
    // `microsToDollarString`, not `formatMicros`: this value goes back into a number input and
    // must round-trip through `dollarsToMicros` unchanged, so it carries no '$' and no comma.
    purchasePrice:
      row.purchasePriceMicros === null ? '' : microsToEditableDollars(row.purchasePriceMicros),
    purchaseDate: row.purchaseDate ?? '',
    notes: row.notes ?? '',
  }
}

/** Microdollars to the plain decimal string an `<input>` can hold and `dollarsToMicros` can
 *  parse back. Separate from `formatMicros` on purpose — a '$' in a number input is a validation
 *  failure on the next save. */
function microsToEditableDollars(micros: bigint): string {
  const whole = micros / 1_000_000n
  const fraction = micros % 1_000_000n
  if (fraction === 0n) return whole.toString()
  // Two decimals is right for an amount; a purchase price is never quoted finer.
  const cents = (fraction + 5_000n) / 10_000n
  return `${whole.toString()}.${cents.toString().padStart(2, '0')}`
}

/** The group slugs, for the filter bar. Exported from here so the page needs one import. */
export const EQUIPMENT_GROUP_FILTERS = EQUIPMENT_CATEGORY_GROUPS.map((group) => ({
  slug: groupSlug(group.label),
  label: group.label,
}))
