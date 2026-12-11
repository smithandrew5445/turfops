import 'server-only'

import { and, asc, count, desc, eq, ilike, isNull, ne, max, type SQL } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { properties } from '@/db/schema/properties'
import { visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'
import { formatDate, parseCalendarDate } from '@/lib/datetime'
import {
  type CustomerFormValues,
  type CustomerList,
  type CustomerListCounts,
  type CustomerListFilters,
  type CustomerListRow,
  type CustomerPropertyRow,
  type CustomerRecord,
} from '@/components/office/customer-list-view-model'

import type { Viewer } from './viewer'

// THE BOOK OF BUSINESS BY ACCOUNT (TURF-009) — the billing entity's own screens.
//
// Until this file, a customer was reachable only by opening a property and reading the name on it.
// The entity the business actually INVOICES had no screen, which is the gap the ticket names: an
// HOA with three addresses is one customer, one invoice, one contact (docs/domain-rules.md §5), and
// nothing in the app made that relationship navigable in the direction that matters.
//
// GATED ON `customer:read:list`, which office holds and crew does not — enforced by a module-load
// invariant in src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS ("crew cannot read the full
// customer list", docs/standards.md § Security). The caller authorizes and passes the resolved
// `Viewer` in; this module never reads a session (ADR-0002 — a query that fetched its own session
// would make the caller's guard optional, and an optional guard is a missing guard). The permission
// is re-checked below anyway: defence in depth costs one comparison, and the failure direction is
// an empty list rather than the whole book.
//
// EXPLICIT COLUMN SELECTION. A Server Component that renders a subset still serializes the whole
// object into the RSC payload (docs/security-baseline.md § 1), so each select lists exactly what
// the screen draws. `terms`, `invoice_delivery_method` and `tax_exempt_certificate` ARE selected on
// the record — they are on the redaction list in roles.ts, and that is not a contradiction: these
// screens are behind `customer:read:list`, a permission only office holds, and the redaction list
// exists to keep those columns off a CREW-reachable payload. There is no crew surface here at all.
//
// NO MONEY ANYWHERE IN THIS FILE. `customers` carries terms and a delivery method, not amounts, so
// nothing goes through src/lib/money.ts. There is deliberately no lifetime-value or revenue figure:
// ADR-0014, and no verified period aggregate exists to compute one from.

// ---------------------------------------------------------------------------
// Filters — a search param is hostile input
// ---------------------------------------------------------------------------

// The enum restates the view model's union rather than deriving from it, because a Zod enum needs a
// runtime array and the contract is types only. That duplication is checked, not trusted:
// `parseCustomerListFilters` returns `CustomerListFilters`, so adding a member here without adding
// it there — or vice versa — fails to compile at that return.
//
// THREE STATUSES IN THE FILTER, WHERE THE TICKET NAMES TWO. TURF-009 says "filterable by status
// (active, suspended, all)" and was written before `inactive` existed. A filter that cannot select
// the third value would make the closed account (Nordgren Family Trust) reachable only through the
// `all` view and impossible to isolate — and the counts would not add up on screen, which is worse
// than a missing chip because it reads as a bug in the data.
const statusFilter = z.enum(['all', 'active', 'suspended', 'inactive'])
const listSort = z.enum(['name', 'properties'])
const sortDirection = z.enum(['asc', 'desc'])

/** How long a search string may be. Generous for a name, short enough that nothing large is ever
 *  bound into a LIKE pattern. */
const MAX_SEARCH_LENGTH = 80

export type {
  CustomerList,
  CustomerListCounts,
  CustomerListFilters,
  CustomerListRow,
  CustomerRecord,
}

/**
 * A URL search param, narrowed to one string.
 *
 * `?status=a&status=b` yields an array, and `?status` yields ''. Both are trivially craftable and
 * neither is a value, so both become `undefined` and take the default.
 */
function firstParam(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * PARSE, DON'T TRUST. Every field falls back to its default rather than throwing, because a
 * hand-typed or stale URL is an ordinary event and a 500 on `?sort=nope` is a worse answer than the
 * default sort. The parsed values are the only thing that reaches the query.
 *
 * `q` is CAPPED, NOT VALIDATED against a pattern, because a customer name is free text: "City of
 * Larkhaven Township — Public Works" contains an em dash and "Nordgren Family Trust" contains nothing
 * special, and a character whitelist would reject a legitimate search with no way forward. It is
 * bound as a parameter by Drizzle and never interpolated — see `searchCondition` for how the LIKE
 * wildcards in it are handled.
 */
export function parseCustomerListFilters(
  searchParams: Record<string, unknown> = {},
): CustomerListFilters {
  const rawQuery = firstParam(searchParams.q)
  return {
    status: statusFilter.catch('all').parse(firstParam(searchParams.status) ?? 'all'),
    q: rawQuery !== undefined && rawQuery.length <= MAX_SEARCH_LENGTH ? rawQuery : null,
    sort: listSort.catch('name').parse(firstParam(searchParams.sort) ?? 'name'),
    dir: sortDirection.catch('asc').parse(firstParam(searchParams.dir) ?? 'asc'),
  }
}

// ---------------------------------------------------------------------------
// Search — the first one in the app
// ---------------------------------------------------------------------------

/**
 * The LIKE metacharacters a user can type, escaped so they match literally.
 *
 * `%` and `_` are wildcards inside a LIKE pattern, and `\` escapes them. A customer searching for
 * "100%" or "a_b" means those characters; without this, "%" alone would match every row and read as
 * a broken filter rather than a wildcard the operator did not know they had typed. This is NOT an
 * injection defence — Drizzle binds the pattern as a parameter and it never reaches SQL as text —
 * it is a correctness one, which is why the backslash is escaped first.
 */
function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/[%_]/g, (char) => `\\${char}`)
}

/**
 * CASE-INSENSITIVE SUBSTRING MATCH ON THE NAME, and deliberately nothing cleverer.
 *
 * `ilike '%term%'`, which is a sequential scan over the table. That is the right call at TEN
 * CUSTOMERS and would still be the right call at a thousand: the ticket's criterion is "searchable
 * by name", and a trigram index or a full-text column would be a migration, an extension
 * (`pg_trgm`), and a second thing to keep in agreement with the column — against a table the whole
 * of which fits in one page. The portability budget says plain Postgres (CLAUDE.md), and a
 * `pg_trgm` dependency is exactly the sort of thing that turns the phase-2 move into a rewrite.
 *
 * WHERE THIS STOPS BEING RIGHT, stated so the next person can tell: a leading-wildcard `ilike`
 * cannot use a btree index, so when this table reaches a scale where the scan is measurable — tens
 * of thousands of rows, which this single-tenant business will never see — the fix is `pg_trgm`
 * plus a GIN index on `lower(name)`, not a cleverer query.
 *
 * SEARCHES THE NAME ONLY, matching the ticket. Not the contact name, not the email: "searchable by
 * name" is one field, and quietly widening it would mean a search for "Ron" returning an account
 * whose NAME does not contain "Ron" (Fernhollow Self Storage, contact Ron Dembrowski) with nothing
 * on the row explaining why it matched.
 */
function searchCondition(query: string | null): SQL | undefined {
  if (query === null) return undefined
  return ilike(customers.name, `%${escapeLikePattern(query)}%`)
}

function statusCondition(status: CustomerListFilters['status']): SQL | undefined {
  return status === 'all' ? undefined : eq(customers.status, status)
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

// THE SELECT IS THE SECURITY BOUNDARY, and it is deliberately exactly the fields
// `CustomerListRow` declares. No terms, no delivery method and no certificate on the LIST: the
// table does not draw them, and an unrendered column is still a shipped column.
const LIST_COLUMNS = {
  id: customers.id,
  name: customers.name,
  type: customers.type,
  status: customers.status,
  billingContactName: customers.billingContactName,
  billingPhone: customers.billingPhone,
  billingEmail: customers.billingEmail,
} as const

/** A customer row as it leaves SQL, before the property count is attached. */
export type CustomerListDbRow = Omit<CustomerListRow, 'propertyCount'>

/** One row per customer that has at least one live property. */
export type CustomerPropertyCountDbRow = {
  customerId: string
  propertyCount: number
}

/**
 * Join the property counts onto the customer rows, then apply the property-count sort.
 *
 * Kept separate from the SQL for two reasons — the same two as `assemblePropertyList`. It is where
 * the derivations live (the zero-property default, the sort's tie-breaking), and those are exactly
 * what a unit test needs to reach without a database. And the count arrives from a SECOND
 * statement, so ordering by it in the first would order by a column that is not there.
 *
 * A count of ZERO is a real answer and must survive: an account created this morning with no
 * address yet is the ordinary case on a brand-new customer, and it is precisely the row an operator
 * goes looking for ("I made the account, now where do I add the property"). A missing map entry
 * therefore becomes 0, never a dropped row.
 */
export function assembleCustomerList(input: {
  rows: readonly CustomerListDbRow[]
  countRows: readonly CustomerPropertyCountDbRow[]
  counts: CustomerListCounts
  filters: CustomerListFilters
}): CustomerList {
  const { rows, countRows, counts, filters } = input

  const countByCustomer = new Map<string, number>()
  for (const row of countRows) {
    countByCustomer.set(row.customerId, row.propertyCount)
  }

  const withCounts: CustomerListRow[] = rows.map((row) => ({
    ...row,
    propertyCount: countByCustomer.get(row.id) ?? 0,
  }))

  if (filters.sort !== 'properties') {
    return { rows: withCounts, counts, filters }
  }

  const direction = filters.dir === 'desc' ? -1 : 1
  const sorted = [...withCounts].sort((a, b) => {
    const byCount = (a.propertyCount - b.propertyCount) * direction
    if (byCount !== 0) return byCount
    // Alphabetical within an equal count, ALWAYS ascending regardless of `dir`: the direction the
    // operator chose applies to the property count they sorted by, and flipping the name order too
    // would make the six single-property accounts appear to shuffle for no reason.
    return a.name.localeCompare(b.name)
  })

  return { rows: sorted, counts, filters }
}

/**
 * The customer list.
 *
 * Returns an empty list — not a throw, and never the whole book — for a viewer without
 * `customer:read:list`.
 */
export async function getCustomerList(
  viewer: Viewer,
  filters: CustomerListFilters,
): Promise<CustomerList> {
  const empty: CustomerList = {
    rows: [],
    counts: { total: 0, active: 0, suspended: 0, inactive: 0, bookTotal: 0 },
    filters,
  }
  if (!can(viewer.role, 'customer:read:list')) return empty

  const search = searchCondition(filters.q)

  // INDEX: leads on `customers_active_name_idx` (deleted_at, name) for the default sort, which
  // bedrock added naming this query. The `ilike` is a filter applied on top and cannot use an index
  // — see the note on `searchCondition` for why that is the right trade at this size.
  const rows = await db
    .select(LIST_COLUMNS)
    .from(customers)
    .where(and(isNull(customers.deletedAt), statusCondition(filters.status), search))
    .orderBy(...listOrderBy(filters))

  // ONE grouped statement for every chip count the screen needs.
  //
  // Grouped by status over the SEARCH scope but NOT the status scope, deliberately: clicking
  // "Suspended" must not zero the other three chips and strand the operator with no way back. The
  // search IS applied, because a chip reading "Active 8" beside two search results would be
  // describing a different list than the one on screen.
  const statusCountRows = await db
    .select({ status: customers.status, rowCount: count(customers.id) })
    .from(customers)
    .where(and(isNull(customers.deletedAt), search))
    .groupBy(customers.status)

  const counts: CustomerListCounts = {
    total: 0,
    active: 0,
    suspended: 0,
    inactive: 0,
    bookTotal: 0,
  }
  for (const row of statusCountRows) {
    // count(*) arrives from the driver as a string; a customer count fits in an int many times over.
    const n = Number(row.rowCount)
    counts[row.status] += n
    counts.total += n
  }

  // `bookTotal` ignores BOTH the status filter and the search, which is the only figure that can
  // tell "no customers yet" (wants the action that fills the list) from "nothing matched that
  // search" (wants a way back out). A count of the filtered set is 0 for both.
  //
  // A SEPARATE STATEMENT RATHER THAN A SUM OF THE ABOVE, because the above is already narrowed by
  // the search. Skipped entirely when not searching, where the two are the same number by
  // construction — one round trip saved on the common path, and no chance of the two disagreeing.
  if (search === undefined) {
    counts.bookTotal = counts.total
  } else {
    const bookRows = await db
      .select({ rowCount: count(customers.id) })
      .from(customers)
      .where(isNull(customers.deletedAt))
    counts.bookTotal = Number(bookRows[0]?.rowCount ?? 0)
  }

  return assembleCustomerList({
    rows,
    countRows: await getPropertyCounts(rows.map((row) => row.id)),
    counts,
    filters,
  })
}

function listOrderBy(filters: CustomerListFilters) {
  const dir = filters.dir === 'desc' ? desc : asc

  // `properties` is sorted in memory (see assembleCustomerList), so it falls through to the name
  // ordering here — which then survives as the stable secondary ordering.
  if (filters.sort === 'properties') {
    return [asc(customers.name), asc(customers.id)]
  }
  // Two customers can legitimately share a name (two "Smith" residential accounts on different
  // streets), so the id is the final tiebreak. Without it the two swap places between page loads
  // and the operator loses their place.
  return [dir(customers.name), asc(customers.id)]
}

/**
 * Live properties per customer, for the list's count column.
 *
 * A GROUPED SECOND STATEMENT rather than a join with `count(*)` on the first, because the first
 * statement's whole job is one row per customer and a join to properties would multiply it — an
 * HOA with three addresses would appear three times, and fixing that with a `group by` over every
 * selected column is a worse query than two simple ones.
 *
 * Leads on `properties_customer_idx` (customer_id, deleted_at, label), which bedrock added naming
 * this exact query ("the properties tab on customer detail, TURF-009").
 *
 * COUNTS ARCHIVED PROPERTIES TOO (`is_active = false` is not excluded). See the note on
 * `CustomerListRow.propertyCount`: the list answers "how big is this account", and an address we
 * have stopped servicing is still on the books. The record screen is where the two are told apart.
 */
async function getPropertyCounts(
  customerIds: readonly string[],
): Promise<readonly CustomerPropertyCountDbRow[]> {
  // An empty page is a legitimate state (a search with no hits), and a grouped query over an empty
  // id list is a round trip for a guaranteed-empty result.
  if (customerIds.length === 0) return []

  // NOT filtered by `inArray(customers.id, …)`, deliberately: the grouped count over the whole
  // properties table is 16 rows today and the join key is indexed, so binding ten ids buys nothing
  // and the unbound form stays correct when the list is paginated later.
  const rows = await db
    .select({ customerId: properties.customerId, rowCount: count(properties.id) })
    .from(properties)
    .where(isNull(properties.deletedAt))
    .groupBy(properties.customerId)

  return rows.map((row) => ({
    customerId: row.customerId,
    propertyCount: Number(row.rowCount),
  }))
}

// ---------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------

const RECORD_COLUMNS = {
  id: customers.id,
  name: customers.name,
  status: customers.status,
  type: customers.type,
  billingContactName: customers.billingContactName,
  billingEmail: customers.billingEmail,
  billingPhone: customers.billingPhone,
  billingAddressLine1: customers.billingAddressLine1,
  billingAddressLine2: customers.billingAddressLine2,
  billingCity: customers.billingCity,
  billingState: customers.billingState,
  billingPostalCode: customers.billingPostalCode,
  terms: customers.terms,
  invoiceDeliveryMethod: customers.invoiceDeliveryMethod,
  customerSince: customers.customerSince,
  taxExemptCertificate: customers.taxExemptCertificate,
} as const

/**
 * The five billing-address columns as renderable lines.
 *
 * Returns an EMPTY ARRAY rather than a placeholder when nothing is recorded, because a null billing
 * address is the ORDINARY case and not missing data: most residential customers are billed at the
 * property we service (the schema says so at the column). The panel states that rather than showing
 * five blanks.
 */
export function toBillingAddressLines(row: {
  billingAddressLine1: string | null
  billingAddressLine2: string | null
  billingCity: string | null
  billingState: string | null
  billingPostalCode: string | null
}): readonly string[] {
  const lines: string[] = []
  for (const line of [row.billingAddressLine1, row.billingAddressLine2]) {
    if (line !== null && line.trim() !== '') lines.push(line.trim())
  }

  // City, state and ZIP compose into one line in the shape a mailing label wants, and each is
  // independently nullable — a row with a city and no ZIP still produces a usable line rather than
  // "Fishers,  ".
  const cityState = [row.billingCity, row.billingState]
    .filter((part): part is string => part !== null && part.trim() !== '')
    .map((part) => part.trim())
  const locality = [
    cityState.length === 2 ? `${cityState[0]}, ${cityState[1]}` : cityState[0],
    row.billingPostalCode?.trim(),
  ]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' ')
  if (locality !== '') lines.push(locality)

  return lines
}

/** "Customer since April 2021". Month precision, because the column is a `date` and the answer to
 *  "how long have we had them" is never a day. Null stays null — an unknown start date is not
 *  "since today". */
function toCustomerSinceLabel(customerSince: string | null): string | null {
  if (customerSince === null) return null
  // `parseCalendarDate` reads the 'YYYY-MM-DD' string in the business timezone, so an account
  // opened on the 1st does not render as the previous month for a viewer west of UTC (ADR-0010).
  const date = parseCalendarDate(customerSince)
  if (Number.isNaN(date.getTime())) return null
  return `Customer since ${date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`
}

/**
 * The customer record: contact, billing standing, and every service location on the account.
 *
 * Returns null both when the customer does not exist and when this viewer may not see it — the two
 * are deliberately indistinguishable, so a 404 cannot be used to probe which customer IDs are real.
 */
export async function getCustomerRecord(
  customerId: string,
  viewer: Viewer,
): Promise<CustomerRecord | null> {
  if (!can(viewer.role, 'customer:read:list')) return null

  const rows = await db
    .select(RECORD_COLUMNS)
    .from(customers)
    .where(and(eq(customers.id, customerId), isNull(customers.deletedAt)))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  return {
    id: row.id,
    name: row.name,
    status: row.status,
    type: row.type,
    billingContactName: row.billingContactName,
    billingEmail: row.billingEmail,
    billingPhone: row.billingPhone,
    billingAddressLines: toBillingAddressLines(row),
    terms: row.terms,
    invoiceDeliveryMethod: row.invoiceDeliveryMethod,
    customerSinceLabel: toCustomerSinceLabel(row.customerSince),
    taxExemptCertificate: row.taxExemptCertificate,
    properties: await getCustomerProperties(customerId),
  }
}

/**
 * Every service location on the account, with the date each was last worked.
 *
 * A LEFT JOIN AND A GROUPED MAX, not a per-property subquery: one statement, and a property with no
 * visit history must still appear. A newly added address that has never been worked is exactly the
 * row the operator is looking for when they open this screen.
 *
 * ORDERED BY LABEL THEN ADDRESS, matching `properties_customer_idx` (customer_id, deleted_at,
 * label). An HOA's six properties are distinguished by the operator's own shorthand, so that is
 * what they scan.
 *
 * CANCELED VISITS ARE EXCLUDED from "last worked", the same rule the property list's crew colour
 * uses: work that never happened is not a date this address was serviced. A scheduled future visit
 * IS included, deliberately — the question this answers is "is this address live", and next
 * Tuesday's booking answers it better than last month's mow.
 */
async function getCustomerProperties(
  customerId: string,
): Promise<readonly CustomerPropertyRow[]> {
  const rows = await db
    .select({
      id: properties.id,
      label: properties.label,
      addressLine1: properties.addressLine1,
      addressLine2: properties.addressLine2,
      city: properties.city,
      state: properties.state,
      postalCode: properties.postalCode,
      propertyType: properties.type,
      isActive: properties.isActive,
      lastVisitDate: max(visits.scheduledDate),
    })
    .from(properties)
    .leftJoin(
      visits,
      and(
        eq(visits.propertyId, properties.id),
        isNull(visits.deletedAt),
        ne(visits.status, 'canceled'),
      ),
    )
    .where(and(eq(properties.customerId, customerId), isNull(properties.deletedAt)))
    .groupBy(
      properties.id,
      properties.label,
      properties.addressLine1,
      properties.addressLine2,
      properties.city,
      properties.state,
      properties.postalCode,
      properties.type,
      properties.isActive,
    )
    .orderBy(asc(properties.label), asc(properties.addressLine1), asc(properties.id))

  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    propertyType: row.propertyType,
    isActive: row.isActive,
    lastVisitLabel: toLastVisitLabel(row.lastVisitDate),
  }))
}

/** `max(scheduled_date)` over a `date` column arrives as 'YYYY-MM-DD', or null when the property has
 *  no visit. Formatted through the one date helper (ADR-0010) rather than sliced by hand. */
export function toLastVisitLabel(lastVisitDate: string | null): string | null {
  if (lastVisitDate === null) return null
  const date = parseCalendarDate(lastVisitDate)
  if (Number.isNaN(date.getTime())) return null
  return formatDate(date)
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

/**
 * The customer, shaped for the edit form — every value a string, ready to round-trip.
 *
 * Gated on `customer:write`, not `customer:read:list`: this is the read that BACKS a write, and a
 * viewer who cannot save should not be handed a populated form to fill in. Returns null for a
 * missing row, which the page turns into a 404.
 */
export async function getCustomerForEdit(
  customerId: string,
  viewer: Viewer,
): Promise<CustomerFormValues | null> {
  if (!can(viewer.role, 'customer:write')) return null

  const rows = await db
    .select(RECORD_COLUMNS)
    .from(customers)
    .where(and(eq(customers.id, customerId), isNull(customers.deletedAt)))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  // Nulls become '', which is what an empty input submits — so a field the owner never filled in
  // round-trips as still-empty rather than as the literal string "null".
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    type: row.type,
    billingContactName: row.billingContactName ?? '',
    billingEmail: row.billingEmail ?? '',
    billingPhone: row.billingPhone ?? '',
    billingAddressLine1: row.billingAddressLine1 ?? '',
    billingAddressLine2: row.billingAddressLine2 ?? '',
    billingCity: row.billingCity ?? '',
    billingState: row.billingState ?? '',
    billingPostalCode: row.billingPostalCode ?? '',
    terms: row.terms,
    invoiceDeliveryMethod: row.invoiceDeliveryMethod,
    // Already 'YYYY-MM-DD' from the `date` column, which is exactly what `<input type="date">`
    // wants. Deliberately NOT parsed into a Date and re-formatted: that round trip is where a
    // timezone would enter a value that never had one (docs/standards.md § Money and time).
    customerSince: row.customerSince ?? '',
    taxExemptCertificate: row.taxExemptCertificate ?? '',
  }
}
