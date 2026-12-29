// The role model, as a real modeled concept rather than an `is_admin` boolean
// (CLAUDE.md § Known future direction, TURF-011). A boolean cannot express "sees only its
// own properties", which is exactly what the deferred customer role needs — so the third
// role exists in this file today and is simply not enabled.
//
// This file is deliberately pure: no database, no framework, no I/O. It is the policy.
// `src/auth/guard.ts` is the mechanism that applies it. Keeping them apart is what makes
// every role/permission pair unit-testable without a session, a request, or a connection.

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

// `customer` is expressible now and NOT built now. Adding it later means granting it
// permissions below and flipping it in ENABLED_ROLES — no migration, no boolean rework.
export const ROLES = ['office', 'crew', 'customer'] as const

export type Role = (typeof ROLES)[number]

// Slice 1 ships two roles. A user row carrying `customer` is a data error until the portal
// phase, so the guards must reject it rather than treat an unenabled role as harmless.
export const ENABLED_ROLES: readonly Role[] = ['office', 'crew'] as const

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}

export function isEnabledRole(value: unknown): value is Role {
  return isRole(value) && ENABLED_ROLES.includes(value)
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

// Named capabilities, not screen names. A screen can be renamed or split; "may read
// pricing" is a durable statement about data. The `:scope` suffix carries the row filter,
// because "crew may read visits" and "crew may read TODAY'S ASSIGNED visits" are different
// permissions and collapsing them is how the full customer list leaks.
export const PERMISSIONS = [
  // Visits
  'visit:read:assigned_today',
  'visit:read:all',
  'visit:write:field_progress', // start/complete/skip, crew note, arrival + departure
  'visit:write:job_costing', // revenue, labor cost, materials cost — office numbers
  'visit:write:schedule', // create, reschedule, cancel, assign crew

  // Customers
  'customer:read:for_assigned_visit', // the one account behind a visit on today's route
  'customer:read:list', // the full book of business
  'customer:write',

  // Read and write together: one office person works a lead from first call to signed customer, and a
  // lead is a private person's contact details, so a crew device has no use for either half.
  'lead:manage',

  'invoice:manage',
  // The business's own details, and what we email customers in its name.
  'settings:manage',

  // Properties
  'property:read:for_assigned_visit',
  'property:read:list',
  'property:write',

  // Money
  'pricing:read',
  'financials:read', // revenue, labor cost, margin, per-worker profitability

  // Photos
  'photo:write',
  'photo:read:for_assigned_visit',
  'photo:read:all',
  'photo:moderate',

  // Equipment (TURF-032). Two permissions rather than one, for the same reason visits have
  // five: reading the fleet list and editing the fleet record are different capabilities, and
  // the read carries `purchase_price_micros` — a real acquisition fact the owner has (ADR-0014)
  // and one crew must never hold. There is no `:for_assigned_visit` read scope yet because
  // there is no crew-facing equipment surface; TURF-033's crew↔equipment assignment screen is
  // where that scope gets designed, and it needs its own query with the price column absent
  // from the select rather than a redaction pass over the office one.
  'equipment:read:list',
  'equipment:write',

  // TURF-060. The crew-scoped equipment surface this file's note above predicted: "there is no
  // `:for_assigned_visit` read scope yet ... and it needs its own query with the price column absent
  // from the select rather than a redaction pass over the office one." That is exactly what these
  // two are, and why `equipment:read:list` stays crew-forbidden.
  //
  // `equipment:read:assigned` — the machines a crew currently holds, via the open
  // `crew_equipment_assignments` row. Served by its own query that never SELECTs
  // `purchase_price_micros`, so the acquisition fact cannot reach a tablet even by accident. The
  // crew needs this only to LABEL the reading they are entering ("Truck 1 — F-250"): an odometer
  // box with no truck on it is how a reading lands on the wrong machine.
  'equipment:read:assigned',
  // `equipment:write:daily_log` — write an odometer/hour-meter reading for a machine they hold.
  // Deliberately NOT `equipment:write`, which is the fleet record: make/model/year/purchase price.
  // A crew recording a dash reading must not be able to edit what the truck COST. Separate
  // permissions because they are separate capabilities on the same table.
  'equipment:write:daily_log',

  // The crew roster (TURF-069): people's names and employment types. One permission, not a read/write
  // pair, because no role may see it without maintaining it.
  'roster:manage',

  // The information section — shop processes and tutorials (Slice 3).
  //
  // `info:read` is the FIRST crew read permission that is not scoped to today's assigned work, and
  // that is correct rather than an oversight: the binder is shop content, not a row the crew has been
  // dispatched to. There is nothing to scope it by.
  'info:read',
  'info:write',

  // Administration
  'division:write',
  'user:manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

// Crew grants are an ALLOW-LIST, and short on purpose. Anything absent is denied, so a new
// permission added above is denied to crew by default rather than accidentally inherited.
const CREW_PERMISSIONS: readonly Permission[] = [
  'visit:read:assigned_today',
  'visit:write:field_progress',
  'customer:read:for_assigned_visit',
  'property:read:for_assigned_visit',
  'photo:write',
  'photo:read:for_assigned_visit',
  // TURF-060: the odometer banner on /today. Read the machines this crew holds (no price column in
  // the query) and write a daily reading for one. Both are narrower than their office counterparts,
  // which remain forbidden below.
  'equipment:read:assigned',
  'equipment:write:daily_log',
  // Read the shop binder. Authoring is office-only — a crew member writing a shop procedure on a
  // phone in a truck is not a use case anyone asked for, and `info:write` in crew hands is a
  // stored-content write path onto every other crew's tablet.
  'info:read',
] as const

// Office is the owner/operator of a single-tenant business: full access by design
// (ADR: no multi-tenancy, ever). Enumerated rather than "everything" so that a future
// permission requiring deliberate thought still shows up as a diff here.
const OFFICE_PERMISSIONS: readonly Permission[] = PERMISSIONS

// Deferred. Empty is correct and load-bearing: if the enum value ever reaches a guard
// before the portal is built, every check fails closed.
const CUSTOMER_PERMISSIONS: readonly Permission[] = [] as const

export const ROLE_PERMISSIONS: Readonly<Record<Role, ReadonlySet<Permission>>> = {
  office: new Set(OFFICE_PERMISSIONS),
  crew: new Set(CREW_PERMISSIONS),
  customer: new Set(CUSTOMER_PERMISSIONS),
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value)
}

export function can(role: Role, permission: Permission): boolean {
  if (!isEnabledRole(role)) return false
  return ROLE_PERMISSIONS[role].has(permission)
}

// Runtime entry point for a permission NAME that did not come from the type system: a seed
// script, a database row, a config file. Returns false for anything unrecognised, so a
// renamed or misspelled permission fails closed instead of being cast into existence with
// `as Permission` (docs/standards.md: no assertions to silence the compiler).
export function canByName(role: unknown, permission: unknown): boolean {
  if (!isRole(role) || !isPermission(permission)) return false
  return can(role, permission)
}

export function canAll(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.every((p) => can(role, p))
}

export function permissionsFor(role: Role): readonly Permission[] {
  return [...ROLE_PERMISSIONS[role]].sort()
}

// ---------------------------------------------------------------------------
// The hard rule, encoded
// ---------------------------------------------------------------------------

// TURF-011 and docs/standards.md § Security: crew CANNOT read pricing, financials, revenue
// fields, or the full customer list. This list is the machine-checked form of that
// sentence. Granting any of these to crew is not a judgement call to be argued in review —
// it throws at module load, so the app will not boot.
export const CREW_FORBIDDEN_PERMISSIONS: readonly Permission[] = [
  'pricing:read',
  'financials:read',
  'customer:read:list',
  'property:read:list',
  'visit:read:all',
  'visit:write:job_costing',
  'visit:write:schedule',
  'customer:write',
  'lead:manage',
  'invoice:manage',
  'settings:manage',
  'property:write',
  // The fleet list carries every machine's purchase price, and the whole point of the record is
  // that the office maintains it. A crew tablet holding either of these is the same class of
  // leak as holding the book of business.
  //
  // TURF-060 NARROWED, IT DID NOT WEAKEN, THIS RULE. Crew now holds `equipment:read:assigned` and
  // `equipment:write:daily_log`, which are absent from this list deliberately — they are the scoped
  // pair, not these. The distinction is the whole point: `:read:assigned` is served by a query that
  // never SELECTs `purchase_price_micros`, and `:write:daily_log` writes a dash reading rather than
  // the fleet record. If a future change makes `:read:assigned` select the price column, this
  // invariant will NOT catch it — `assertNoRestrictedFields` is what catches that, and the
  // crew-scoped query is wired to it.
  'equipment:read:list',
  'equipment:write',
  // Who is on which crew is office-only (TURF-069): crews do not manage or browse the roster.
  'roster:manage',
  'photo:read:all',
  'photo:moderate',
  // Authoring the shop binder is office-only. Note that `info:READ` is deliberately granted to crew —
  // it is the one crew read that is not row-scoped, because shop content has no row to scope by.
  // Writing is the opposite: it is a stored-content path onto every other crew's tablet, and it is
  // where an article carrying pricing would be authored.
  'info:write',
  'division:write',
  'user:manage',
] as const

function assertGrantInvariants(): void {
  for (const forbidden of CREW_FORBIDDEN_PERMISSIONS) {
    if (ROLE_PERMISSIONS.crew.has(forbidden)) {
      throw new Error(
        `Role invariant violated: crew must never hold "${forbidden}". ` +
          'See TURF-011 and docs/security-baseline.md. Crew sees today\'s assigned work only.',
      )
    }
  }

  // Every permission must be reachable by someone, or it is dead policy that silently
  // locks a feature nobody can use.
  for (const permission of PERMISSIONS) {
    const reachable = ENABLED_ROLES.some((role) => ROLE_PERMISSIONS[role].has(permission))
    if (!reachable) {
      throw new Error(`Permission "${permission}" is granted to no enabled role.`)
    }
  }
}

assertGrantInvariants()

// ---------------------------------------------------------------------------
// Row scope
// ---------------------------------------------------------------------------

// "Crew sees today's assigned work only" is a WHERE clause, not a UI decision. The query
// layer asks for the scope and must filter by it; there is no unscoped crew read path.
export type VisitScope =
  | { kind: 'all' }
  | { kind: 'assigned_today'; assignedCrew: string; localDate: string }
  | { kind: 'none' }

export function visitScopeFor(
  role: Role,
  context: { assignedCrew?: string | null; localDate?: string | null },
): VisitScope {
  if (!isEnabledRole(role)) return { kind: 'none' }
  if (role === 'office') return { kind: 'all' }

  // A crew session with no crew assignment or no resolved local date gets nothing rather
  // than everything. Failing open here would hand a crew tablet the whole route book.
  const { assignedCrew, localDate } = context
  if (!assignedCrew || !localDate) return { kind: 'none' }
  return { kind: 'assigned_today', assignedCrew, localDate }
}

// ---------------------------------------------------------------------------
// Field-level redaction
// ---------------------------------------------------------------------------

// Row scoping is not enough. A crew member legitimately reads a visit on their route, and
// that same row carries revenue_cents and labor_cost_cents. Selecting the row is allowed;
// letting those columns reach the device is not.
//
// Two layers, both cheap:
//   1. an explicit list of known money columns from bedrock's schema, and
//   2. a NAME RULE (unit suffix + whole-segment money vocabulary), so a column added later is
//      caught before anyone remembers this file exists. See the long note above
//      isRestrictedFinancialField for why this is not the substring match it used to be.
// Money is MICRODOLLARS (`bigint`, 1 dollar = 1_000_000n) — see src/lib/money.ts. The
// legacy `*Cents` spellings stay listed deliberately: they cost nothing, and a stale query
// or a seed script still using the old name must not become a redaction hole.
const RESTRICTED_FIELD_NAMES: readonly string[] = [
  'revenueMicros',
  'revenue_micros',
  'laborCostMicros',
  'labor_cost_micros',
  'materialsCostMicros',
  'materials_cost_micros',
  'materialsBilledMicros',
  'materials_billed_micros',
  'revenueCents',
  'revenue_cents',
  'laborCostCents',
  'labor_cost_cents',
  'materialsCostCents',
  'materials_cost_cents',
  'materialsBilledCents',
  'materials_billed_cents',
  'taxExemptCertificate',
  'tax_exempt_certificate',
  'terms',
  'invoiceDeliveryMethod',
  'invoice_delivery_method',
  // Money names the heuristic deliberately does NOT try to infer, listed explicitly because that
  // is the design: `amount` and `rate` are ambiguous head nouns (saltAmount, applicationRate), so
  // guessing costs a crew screen either way. Anything money-bearing that omits its unit belongs
  // here. Adding the unit instead (`amountDueMicros`) is the better fix at the column.
  'amountDue',
  'amount_due',
  'hourlyRate',
  'hourly_rate',
  'dayRate',
  'day_rate',
  'flatRate',
  'flat_rate',
  'taxRate',
  'tax_rate',
  'discountRate',
  'discount_rate',
  'markup',
  'markupPct',
  'markup_pct',
]

// WHY THIS IS NOT A SUBSTRING MATCH.
//
// It used to be: /(revenue|price|cost|...|total|...)/i tested against the raw field name. That
// matched `totalStops` — the crew screen's "Stop 3 of 11" counter — so the stripper would have
// silently deleted the stop count and the tripwire would have thrown on every field render.
// "False positives fail closed" is only true when the field is genuinely unused; a false
// positive on a REQUIRED crew field breaks the screen, which is not a safe direction to be
// wrong in. So the heuristic is narrowed to two rules that money obeys and counters do not:
//
//   1. A unit suffix. Every money column in this schema ends in `Micros` / `_micros` (and the
//      legacy `Cents` / `_cents`). This is the rule that catches a column added next year.
//   2. A whole-SEGMENT match against money vocabulary. `unitPrice` splits to [unit, price];
//      `totalStops` splits to [total, stops]. Segment matching, not substring, is what keeps
//      `stops` from being read as part of a money word.
//
// `total` / `subtotal` are money words only in TRAILING position (`lineTotal`, `grandTotal`,
// `invoiceTotal`), because in leading position they are quantifiers (`totalStops`,
// `totalMinutes`). That distinction is the whole of finding 15.

/** Money vocabulary, matched as a whole identifier segment in any position. */
const MONEY_SEGMENTS: ReadonlySet<string> = new Set([
  'revenue',
  'revenues',
  'pricing',
  'price',
  'prices',
  'cost',
  'costs',
  'margin',
  'profit',
  'invoice',
  'invoices',
  'billing',
  'billed',
  'balance',
  'payment',
  'payments',
  'payable',
  'receivable',
  'wage',
  'wages',
  'salary',
  'payroll',
  'commission',
  'fee',
  'fees',
  // NOT 'amount' or 'paid' — see TRAILING_ONLY_MONEY_SEGMENTS. Both quantify something physical in
  // leading position (`amountApplied`, `paidTimeOffHours`) and mean money in trailing position
  // (`feeAmount`, `isPaid`).
  // This codebase's own money vocabulary — dollarsToMicros, microsToDollarString,
  // MICROS_PER_DOLLAR. `laborDollars` is the likeliest non-`Micros` money name anyone here would
  // write, and the unit-suffix rule alone does not catch it.
  'dollars',
  'usd',
  'spend',
  'micros',
  'cents',
  // NOT 'rate' / 'rates'. This trade is full of PHYSICAL rates — application rate (lbs per 1,000
  // sq ft), spread rate, snowfall rate, melt rate — and an application rate belongs ON the crew
  // screen, right next to "Apply material (if permitted)". Restricting it would silently delete
  // the number that decides how much salt goes down, or throw and blank the route mid-storm.
  // That is finding 15's bug class exactly, and `rate` is a likelier collision here than `total`
  // was: no money column in this schema is named a bare `*Rate` — every one ends in `Micros`.
  // A money rate is therefore already caught by the unit suffix (`perSqFtRateMicros`).
])

/**
 * Money vocabulary that only reads as money in TRAILING position.
 *
 * `lineTotal` is a sum; `totalStops` is a quantifier. `feeAmount` is money; `amountApplied` is
 * 40 lbs of salt. `isPaid` is a payment fact; `paidTimeOffHours` is a leave balance. In every
 * pair the trailing word is the noun the field IS, and the leading word merely qualifies what
 * follows — which is why position, not presence, is what decides.
 */
const TRAILING_ONLY_MONEY_SEGMENTS: ReadonlySet<string> = new Set([
  'total',
  'totals',
  'subtotal',
  'paid',
  'unpaid',
  // NOT 'amount'. `saltAmount` and `feeAmount` are the same shape — `amount` IS the head noun in
  // both, and only the qualifier says which one is money. That qualifier space is unbounded (salt,
  // sand, water, fuel, mulch...), so no positional rule can separate them, and guessing wrong
  // deletes a material quantity off a crew screen. A money amount that matters carries its unit
  // (`feeAmountMicros`) and is caught by the suffix; otherwise name it explicitly.
])

/**
 * `rate` IS NOT DECIDED BY A WHITELIST. Two attempts at one failed in opposite directions.
 *
 * Attempt 1 put `rate` in `MONEY_SEGMENTS`, which claimed `applicationRate` and `snowfallRate` —
 * finding 15's bug reintroduced on the crew screen. Attempt 2 required a qualifier from a list of
 * money units, which (a) still claimed `snowfallRatePerHour` and `applicationRatePerSqFt`, because
 * the qualifier only had to appear SOMEWHERE in the name, and (b) let `mowingRate`, `weeklyRate`
 * and `plowRate` through, because a whitelist of qualifiers cannot be completed and **fails open**.
 *
 * The lesson is that no name rule can reliably separate "$/hour" from "inches/hour" — both are
 * genuinely rates, and the unit is not in the identifier. So this stops guessing:
 *
 *   A bare `*Rate` is NOT restricted by the heuristic.
 *
 * That is deliberate, and it is safe because the durable rule already covers real money columns:
 * every money column in this schema ends in `Micros` (`perSqFtRateMicros`, `hourlyRateMicros`), so
 * the unit suffix catches them without any vocabulary at all. A money rate that omits the unit is
 * violating `docs/standards.md` § Money and time — "carry the unit in the name" — which is a
 * naming bug to fix at the column, not a case for a heuristic to rescue.
 *
 * Anything genuinely money-bearing whose name resists the rule goes in `RESTRICTED_FIELD_NAMES`
 * explicitly. An explicit list that says what it means beats a heuristic that is wrong twice.
 */

/** `revenueMicros`, `revenue_micros`, `totalCents` — the unit suffix, the durable rule. */
const MONEY_UNIT_SUFFIX = /(micros|cents)$/i

/** Split `perSqFtRateMicros` / `per_inch_price_micros` into lowercase segments. */
function identifierSegments(fieldName: string): string[] {
  return fieldName
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+|\s+/)
    .filter((part) => part !== '')
    .map((part) => part.toLowerCase())
}

export function isRestrictedFinancialField(fieldName: string): boolean {
  if (RESTRICTED_FIELD_NAMES.includes(fieldName)) return true
  if (MONEY_UNIT_SUFFIX.test(fieldName)) return true

  const segments = identifierSegments(fieldName)
  if (segments.some((segment) => MONEY_SEGMENTS.has(segment))) return true

  // No `rate` branch, on purpose — see the long note above. A money rate carries its unit
  // (`hourlyRateMicros`) and is caught by MONEY_UNIT_SUFFIX; one that does not is a naming bug.

  // A position-sensitive word counts only as the HEAD NOUN — the thing the field is, rather than a
  // qualifier of something else. `feeAmount` is money; `amountApplied` is 40 lbs of salt.
  //
  // Structural suffixes are stripped first, because they name the field's FORM, not its subject:
  // `paidAt` is a timestamp OF a payment fact and must still restrict, while `saltAmount` must not
  // — so "is it last?" is too crude a question and "is it the head noun?" is the right one.
  const STRUCTURAL = new Set(['at', 'on', 'by', 'id', 'ids', 'label', 'status', 'flag', 'micros', 'cents'])
  const meaningful = segments.filter((segment) => !STRUCTURAL.has(segment))
  const head = meaningful[meaningful.length - 1]
  if (head !== undefined && TRAILING_ONLY_MONEY_SEGMENTS.has(head)) return true

  // ...but a qualifier BEFORE the head still counts when the head is itself generic: `paidLeave`
  // is leave, whereas `paidInvoice` is money. Only the explicit list decides those, deliberately.
  return false
}

// A role that may read financials sees everything; anyone else gets the field removed.
// Deliberately recursive: visits arrive nested inside a property, and a top-level-only
// strip would ship `property.customer.terms` straight to the tablet.
export function stripRestrictedFields<T>(role: Role, payload: T): T {
  if (can(role, 'financials:read') && can(role, 'pricing:read')) return payload
  return strip(payload, 0) as T
}

const MAX_STRIP_DEPTH = 12

function strip(value: unknown, depth: number): unknown {
  if (depth > MAX_STRIP_DEPTH) return value
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return value
  if (Array.isArray(value)) return value.map((item) => strip(item, depth + 1))

  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (isRestrictedFinancialField(key)) continue
    out[key] = strip(inner, depth + 1)
  }
  return out
}

// A tripwire, not a filter. Reaching this means a read path forgot to redact, which is a
// programming bug — so it throws and reaches an error boundary rather than returning a
// Result the caller might ignore (ADR-0003 § 2).
//
// WIRED AT: src/db/queries/visits.ts (getTodayForCrew), the only crew read boundary in the app.
// The preferred fix when this throws is to stop SELECTING the column for a viewer without
// `financials:read` — see the conditional column spread in src/db/queries/todays-route.ts and
// src/db/queries/property-activity.ts. An unread column cannot leak, and it does not cost a
// recursive walk on every render. stripRestrictedFields is the fallback for a payload whose
// shape you do not control (a vendor response, a generic serializer).
export function assertNoRestrictedFields(role: Role, payload: unknown): void {
  if (can(role, 'financials:read') && can(role, 'pricing:read')) return
  const found = findRestricted(payload, 0)
  if (found) {
    throw new Error(
      `Financial field "${found}" was about to be sent to role "${role}". ` +
        'Omit the column from the SELECT for a viewer without financials:read, or redact with ' +
        'stripRestrictedFields(). See docs/security-baseline.md § 1.',
    )
  }
}

function findRestricted(value: unknown, depth: number): string | null {
  if (depth > MAX_STRIP_DEPTH) return null
  if (value === null || typeof value !== 'object') return null
  if (value instanceof Date) return null
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRestricted(item, depth + 1)
      if (found) return found
    }
    return null
  }

  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (isRestrictedFinancialField(key)) return key
    const found = findRestricted(inner, depth + 1)
    if (found) return found
  }
  return null
}
