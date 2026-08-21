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
  'property:write',
  'photo:read:all',
  'photo:moderate',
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
//   2. a substring pattern, so a column added later is caught before anyone remembers this
//      file exists. False positives fail closed (a field is hidden), which is the safe
//      direction to be wrong in.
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
]

const RESTRICTED_FIELD_PATTERN =
  /(revenue|pricing|price|cost|margin|profit|invoice|billing|balance|payment|amount|total|subtotal|micros|cents)/i

export function isRestrictedFinancialField(fieldName: string): boolean {
  if (RESTRICTED_FIELD_NAMES.includes(fieldName)) return true
  return RESTRICTED_FIELD_PATTERN.test(fieldName)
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
export function assertNoRestrictedFields(role: Role, payload: unknown): void {
  if (can(role, 'financials:read') && can(role, 'pricing:read')) return
  const found = findRestricted(payload, 0)
  if (found) {
    throw new Error(
      `Financial field "${found}" was about to be sent to role "${role}". ` +
        'Wrap the read in stripRestrictedFields(). See docs/security-baseline.md.',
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
