import { describe, expect, it } from 'vitest'
import {
  CREW_FORBIDDEN_PERMISSIONS,
  ENABLED_ROLES,
  PERMISSIONS,
  ROLES,
  ROLE_PERMISSIONS,
  type Permission,
  assertNoRestrictedFields,
  can,
  canAll,
  canByName,
  isEnabledRole,
  isPermission,
  isRestrictedFinancialField,
  isRole,
  permissionsFor,
  stripRestrictedFields,
  visitScopeFor,
} from './roles'

// TURF-011. The value of this file is the DENIALS: an exhaustive role x permission matrix
// so that widening a grant cannot pass review silently.

describe('role model', () => {
  it('models roles as an enum, never an is_admin boolean', () => {
    expect(ROLES).toEqual(['office', 'crew', 'customer'])
  })

  it('expresses the customer role without enabling it (CLAUDE.md future direction)', () => {
    expect(ROLES).toContain('customer')
    expect(ENABLED_ROLES).toEqual(['office', 'crew'])
    expect(ENABLED_ROLES).not.toContain('customer')
  })

  it('narrows unknown values', () => {
    expect(isRole('office')).toBe(true)
    expect(isRole('customer')).toBe(true)
    expect(isRole('admin')).toBe(false)
    expect(isRole('')).toBe(false)
    expect(isRole(null)).toBe(false)
    expect(isRole(undefined)).toBe(false)
    expect(isRole(1)).toBe(false)
    expect(isRole({ role: 'office' })).toBe(false)
  })

  it('treats the unbuilt customer role as not enabled', () => {
    expect(isEnabledRole('office')).toBe(true)
    expect(isEnabledRole('crew')).toBe(true)
    expect(isEnabledRole('customer')).toBe(false)
    expect(isEnabledRole('nonsense')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// The exhaustive matrix
// ---------------------------------------------------------------------------

// Written out longhand rather than derived from ROLE_PERMISSIONS. Deriving it would make the
// test agree with the implementation no matter what the implementation said, which proves
// nothing. Changing a grant must require changing this table.
const EXPECTED_CREW_GRANTS: readonly Permission[] = [
  'visit:read:assigned_today',
  'visit:write:field_progress',
  'customer:read:for_assigned_visit',
  'property:read:for_assigned_visit',
  'photo:write',
  'photo:read:for_assigned_visit',
  // Slice 3. The seventh crew grant, and the first that is NOT scoped to today's assigned work —
  // deliberately, because the shop binder is content rather than a dispatched row and there is
  // nothing to scope it by. `info:write` is on the forbidden list.
  'info:read',
  // TURF-060, the odometer banner. The SCOPED equipment pair, and the point of this entry is the
  // contrast with the two forbidden ones: `equipment:read:list` and `equipment:write` are on the
  // forbidden list and stay there. `:read:assigned` is the machines this crew holds, served by a
  // query that never SELECTs `purchase_price_micros`; `:write:daily_log` writes a dash reading, not
  // the fleet record that says what the truck cost.
  'equipment:read:assigned',
  'equipment:write:daily_log',
]

describe('permission matrix — every role against every permission', () => {
  it('covers every declared permission, so a new one cannot slip in untested', () => {
    // A literal count would go stale on every rename. What actually needs guarding is that
    // the crew table below is a complete decision about every permission that exists — so
    // assert THAT, and let the count follow from it.
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length)
    for (const permission of PERMISSIONS) {
      const decided =
        EXPECTED_CREW_GRANTS.includes(permission) || CREW_FORBIDDEN_PERMISSIONS.includes(permission)
      expect(decided, `no explicit crew decision recorded for "${permission}"`).toBe(true)
    }
    // And no permission is claimed in both tables.
    for (const permission of EXPECTED_CREW_GRANTS) {
      expect(CREW_FORBIDDEN_PERMISSIONS).not.toContain(permission)
    }
  })

  describe('office', () => {
    for (const permission of PERMISSIONS) {
      it(`grants ${permission}`, () => {
        expect(can('office', permission)).toBe(true)
      })
    }
  })

  describe('crew', () => {
    for (const permission of PERMISSIONS) {
      const expected = EXPECTED_CREW_GRANTS.includes(permission)
      it(`${expected ? 'grants' : 'DENIES'} ${permission}`, () => {
        expect(can('crew', permission)).toBe(expected)
      })
    }
  })

  describe('customer (declared, not enabled)', () => {
    for (const permission of PERMISSIONS) {
      it(`DENIES ${permission}`, () => {
        expect(can('customer', permission)).toBe(false)
      })
    }
  })

  it('reports crew grants as exactly the expected short list', () => {
    expect(permissionsFor('crew')).toEqual([...EXPECTED_CREW_GRANTS].sort())
  })

  it('denies a permission name that is not in the enum at all', () => {
    // Via canByName, not `as Permission`. A cast would let a NON-EXISTENT permission
    // typecheck, which is exactly how the earlier `visit:read:everything` typo survived —
    // it defeats the exhaustiveness this suite is meant to provide.
    expect(isPermission('visit:read:all')).toBe(true)
    expect(isPermission('visit:read:everything')).toBe(false)
    expect(canByName('office', 'visit:read:everything')).toBe(false)
    expect(canByName('crew', 'admin:*')).toBe(false)
    expect(canByName('office', '')).toBe(false)
    expect(canByName('office', null)).toBe(false)
  })

  it('denies an unknown role outright rather than defaulting to anything', () => {
    expect(canByName('superuser', 'visit:read:assigned_today')).toBe(false)
    expect(canByName('customer', 'visit:read:assigned_today')).toBe(false)
  })
})

describe('canAll', () => {
  it('requires every permission, not any', () => {
    expect(canAll('office', ['pricing:read', 'financials:read'])).toBe(true)
    // Crew holds the first and not the second: "any" semantics would wrongly allow this.
    expect(canAll('crew', ['visit:write:field_progress', 'financials:read'])).toBe(false)
    expect(canAll('crew', ['visit:read:assigned_today', 'photo:write'])).toBe(true)
  })

  it('is vacuously true for an empty list, which is why the guard rejects empty separately', () => {
    expect(canAll('crew', [])).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The hard rule
// ---------------------------------------------------------------------------

describe('HARD RULE: crew cannot read pricing, financials, or the full customer list', () => {
  for (const forbidden of CREW_FORBIDDEN_PERMISSIONS) {
    it(`crew is denied ${forbidden}`, () => {
      expect(can('crew', forbidden)).toBe(false)
      expect(ROLE_PERMISSIONS.crew.has(forbidden)).toBe(false)
    })
  }

  it('names the specific capabilities TURF-011 forbids', () => {
    expect(CREW_FORBIDDEN_PERMISSIONS).toContain('pricing:read')
    expect(CREW_FORBIDDEN_PERMISSIONS).toContain('financials:read')
    expect(CREW_FORBIDDEN_PERMISSIONS).toContain('customer:read:list')
    expect(CREW_FORBIDDEN_PERMISSIONS).toContain('visit:read:all')
  })

  it('gives crew a read path scoped to assigned work and no unscoped one', () => {
    expect(can('crew', 'visit:read:assigned_today')).toBe(true)
    expect(can('crew', 'visit:read:all')).toBe(false)
    expect(can('crew', 'customer:read:for_assigned_visit')).toBe(true)
    expect(can('crew', 'customer:read:list')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Row scope
// ---------------------------------------------------------------------------

describe('visitScopeFor', () => {
  it('gives office every row', () => {
    expect(visitScopeFor('office', { assignedCrew: null, localDate: '2026-08-21' })).toEqual({
      kind: 'all',
    })
  })

  it("scopes crew to their own crew and today's date", () => {
    expect(visitScopeFor('crew', { assignedCrew: 'Crew 2', localDate: '2026-08-21' })).toEqual({
      kind: 'assigned_today',
      assignedCrew: 'Crew 2',
      localDate: '2026-08-21',
    })
  })

  it('returns none, never all, when a crew session lacks a crew assignment', () => {
    // Failing open here would hand a crew tablet the entire route book.
    expect(visitScopeFor('crew', { assignedCrew: null, localDate: '2026-08-21' })).toEqual({
      kind: 'none',
    })
    expect(visitScopeFor('crew', { assignedCrew: '', localDate: '2026-08-21' })).toEqual({
      kind: 'none',
    })
  })

  it('returns none when the local date could not be resolved', () => {
    expect(visitScopeFor('crew', { assignedCrew: 'Crew 1', localDate: null })).toEqual({
      kind: 'none',
    })
  })

  it('returns none for a role that is not enabled', () => {
    expect(visitScopeFor('customer', { assignedCrew: 'Crew 1', localDate: '2026-08-21' })).toEqual({
      kind: 'none',
    })
  })
})

// ---------------------------------------------------------------------------
// Field redaction
// ---------------------------------------------------------------------------

describe('isRestrictedFinancialField', () => {
  const restricted = [
    // Money is microdollars now (src/lib/money.ts).
    'revenueMicros',
    'revenue_micros',
    'laborCostMicros',
    'labor_cost_micros',
    'materialsCostMicros',
    'materialsBilledMicros',
    // The old cents spellings stay restricted: a stale query must not become a leak.
    'revenueCents',
    'labor_cost_cents',
    'terms',
    'invoiceDeliveryMethod',
    'taxExemptCertificate',
    'unitPrice',
    'marginPct',
    'profitPerHour',
    'billingEmail',
    'totalCents',
    'amountDue',
  ]
  for (const field of restricted) {
    it(`restricts ${field}`, () => {
      expect(isRestrictedFinancialField(field)).toBe(true)
    })
  }

  const allowed = ['id', 'status', 'crewNote', 'assignedCrew', 'addressLine1', 'scheduledDate']
  for (const field of allowed) {
    it(`allows ${field}`, () => {
      expect(isRestrictedFinancialField(field)).toBe(false)
    })
  }

  it('catches a money column added later, because the pattern matches before anyone reads this file', () => {
    expect(isRestrictedFinancialField('seasonalFlatRateMicros')).toBe(true)
    expect(isRestrictedFinancialField('per_inch_price_micros')).toBe(true)
    expect(isRestrictedFinancialField('perSqFtRateMicros')).toBe(true)
  })

  // -------------------------------------------------------------------------
  // FINDING 15: the substring match was the bug.
  // -------------------------------------------------------------------------

  // The pattern used to be a raw substring test including /total/, so it matched `totalStops`
  // — the crew screen's REQUIRED "Stop 3 of 11" counter. That made the whole redaction layer
  // unwireable: the tripwire would throw on every field render and the stripper would silently
  // delete the stop count. A false positive is only "safe" on a field nobody needs.
  //
  // This is the FieldDay key set from src/components/field/field-view-model.ts, flattened. If
  // any name here starts being restricted, the crew screen breaks — so it is asserted, not
  // reviewed.
  const CREW_SCREEN_FIELDS = [
    // FieldDay
    'dayLabel',
    'crewLabel',
    'sequence',
    'totalStops',
    'remainingStops',
    'paceLabel',
    'isAheadOfPace',
    'currentVisit',
    'visits',
    'route',
    // RouteStop
    'visitId',
    'addressLine1',
    'serviceLabel',
    'division',
    'status',
    'contextLabel',
    'skipLabel',
    // CurrentVisit
    'propertyId',
    'city',
    'serviceType',
    'estimatedMinutes',
    'startedAtLabel',
    'elapsedMinutes',
    'closedLabel',
    'navigationHref',
    'crewNotes',
    'scope',
    'lastVisit',
    // ScopeItem / StandingCrewNote / LastVisitContext / preset
    'id',
    'label',
    'qualifier',
    'isDone',
    'body',
    'flag',
    'dateLabel',
    'crewNote',
    'photos',
    'url',
    'alt',
    // Other legitimate non-money names a naive pattern would eat.
    'totalMinutes',
    'stopCount',
    'accumulationInches',
    'materialsUsed',
    'equipmentUsed',
    'laborHours',
    // PHYSICAL rates. This trade is full of them, and an application rate belongs ON the crew
    // screen next to "Apply material (if permitted)" — restricting it would either blank the
    // route mid-storm or silently delete the number that decides how much salt goes down. The
    // first version of this rule put `rate` in the money vocabulary and claimed all of these,
    // which was finding 15's bug class reintroduced on the columns this trade actually needs.
    'applicationRate',
    'spreadRate',
    'flowRate',
    'snowfallRate',
    'accumulationRate',
    'meltRate',
    'completionRate',
    'rateLimit',
  ]
  for (const field of CREW_SCREEN_FIELDS) {
    it(`does not restrict the legitimate crew-screen field ${field}`, () => {
      expect(isRestrictedFinancialField(field)).toBe(false)
    })
  }

  it('does NOT guess whether a bare `*Rate` is money — that is the point', () => {
    // Two whitelist attempts failed in opposite directions before this. Putting `rate` in the
    // money vocabulary claimed applicationRate and snowfallRate. Requiring a "money qualifier"
    // still claimed snowfallRatePerHour and applicationRatePerSqFt (the qualifier only had to
    // appear somewhere) while letting mowingRate and weeklyRate through — a qualifier whitelist
    // cannot be completed, and it fails OPEN.
    //
    // No name rule separates "$/hour" from "inches/hour": both are rates and the unit is not in
    // the identifier. So the heuristic stays out of it, and the two rules that DO hold cover it:
    // a real money column carries its unit, and anything else is named explicitly.
    for (const physical of [
      'applicationRate',
      'spreadRate',
      'snowfallRate',
      'meltRate',
      'flowRate',
      'completionRate',
      'rateLimit',
      // Qualified physical rates — the spellings the previous fix wrongly claimed. An
      // application rate in lbs per 1,000 sq ft is exactly what belongs on a crew screen.
      'snowfallRatePerHour',
      'applicationRatePerSqFt',
      'applicationRatePerAcre',
      'spreadRatePerBag',
      'meltRatePerHour',
    ]) {
      expect(isRestrictedFinancialField(physical), physical).toBe(false)
    }

    // A money rate carrying its unit is caught by the durable rule, with no vocabulary involved.
    for (const money of ['perSqFtRateMicros', 'hourlyRateMicros', 'per_push_rate_micros']) {
      expect(isRestrictedFinancialField(money), money).toBe(true)
    }

    // And the unit-less money rates that really exist are in the explicit list, which is the
    // design rather than a workaround: an explicit name says what it means.
    for (const money of ['hourlyRate', 'hourly_rate', 'taxRate', 'flatRate', 'markup']) {
      expect(isRestrictedFinancialField(money), money).toBe(true)
    }
  })

  it('does not claim a physical AMOUNT, which is the same shape as a money amount', () => {
    // `saltAmount` and `feeAmount` are structurally identical — `amount` is the head noun in both
    // and only the qualifier says which is money. That qualifier space is unbounded (salt, sand,
    // water, fuel, mulch), so the heuristic does not try; guessing wrong deletes a material
    // quantity off a crew screen.
    for (const physical of [
      'saltAmount',
      'amountApplied',
      'waterAmountGallons',
      'paidTimeOffHours',
      'paidLeaveDays',
    ]) {
      expect(isRestrictedFinancialField(physical), physical).toBe(false)
    }
    // Money amounts are covered by the unit suffix or the explicit list.
    for (const money of ['feeAmountMicros', 'amountDue', 'amount_due', 'isPaid', 'paidAt']) {
      expect(isRestrictedFinancialField(money), money).toBe(true)
    }
  })

  it("restricts this codebase's own money vocabulary, not just the schema's column names", () => {
    // The gap redline found in the first version: the unit-suffix rule was sold as "the rule that
    // catches a column added next year", but `laborDollars` is the likeliest non-Micros money name
    // anyone here would write — dollarsToMicros / microsToDollarString / MICROS_PER_DOLLAR are
    // this module's own words. Payment STATUS matters just as much: whether an account has paid is
    // exactly the financial fact a crew must not read off a suspended customer.
    for (const field of [
      'laborDollars',
      'revenueDollars',
      'budget_dollars',
      'materialSpend',
      'isPaid',
      'paidAt',
      'amountPayable',
      'accountsReceivable',
      'crewWages',
      'payrollRun',
      'salaryBand',
      'commissionPct',
      'priceUsd',
    ]) {
      expect(isRestrictedFinancialField(field), field).toBe(true)
    }
  })

  it('still restricts `total` in TRAILING position, where it does mean money', () => {
    // The distinction the fix rests on: leading `total` quantifies, trailing `total` is a sum.
    expect(isRestrictedFinancialField('lineTotal')).toBe(true)
    expect(isRestrictedFinancialField('grandTotal')).toBe(true)
    expect(isRestrictedFinancialField('invoice_total')).toBe(true)
    expect(isRestrictedFinancialField('subtotal')).toBe(true)
  })

  it('restricts on the unit suffix, the rule that survives a vocabulary miss', () => {
    // Even a money column whose name contains no money WORD is caught, because every money
    // column in this schema carries the unit.
    expect(isRestrictedFinancialField('mulchDeliveryMicros')).toBe(true)
    expect(isRestrictedFinancialField('seasonal_flat_cents')).toBe(true)
  })

  it('restricts a money word as a whole segment in any position', () => {
    expect(isRestrictedFinancialField('unitPrice')).toBe(true)
    expect(isRestrictedFinancialField('priceBookId')).toBe(true)
    expect(isRestrictedFinancialField('hourly_rate')).toBe(true)
    expect(isRestrictedFinancialField('marginPct')).toBe(true)
    expect(isRestrictedFinancialField('profitPerHour')).toBe(true)
    expect(isRestrictedFinancialField('billingEmail')).toBe(true)
    expect(isRestrictedFinancialField('amountDue')).toBe(true)
  })
})

describe('stripRestrictedFields', () => {
  // Microdollar bigints, as bedrock's schema now returns them.
  const visit = {
    id: 'v1',
    status: 'complete',
    crewNote: 'gate was locked',
    revenueMicros: 120_000_000n,
    laborCostMicros: 40_000_000n,
    property: {
      id: 'p1',
      addressLine1: '12 Elm St',
      customer: { id: 'c1', name: 'Acme HOA', terms: 'net_30', taxExemptCertificate: 'X-1' },
    },
    photos: [{ id: 'ph1', storageKey: 'k', materialsCostMicros: 9_000_000n }],
  }

  it('leaves office payloads untouched', () => {
    expect(stripRestrictedFields('office', visit)).toEqual(visit)
  })

  it('removes money fields for crew at every nesting depth', () => {
    const seen = stripRestrictedFields('crew', visit) as Record<string, unknown>

    expect(seen.crewNote).toBe('gate was locked')
    expect(seen).not.toHaveProperty('revenueMicros')
    expect(seen).not.toHaveProperty('laborCostMicros')

    const property = seen.property as Record<string, unknown>
    const customer = property.customer as Record<string, unknown>
    expect(customer.name).toBe('Acme HOA')
    // Nested: a top-level-only strip would ship terms to the tablet.
    expect(customer).not.toHaveProperty('terms')
    expect(customer).not.toHaveProperty('taxExemptCertificate')

    const photos = seen.photos as Record<string, unknown>[]
    expect(photos[0]).not.toHaveProperty('materialsCostMicros')
    expect(photos[0]?.storageKey).toBe('k')
  })

  it('strips arrays of visits, which is the crew route sheet shape', () => {
    const route = stripRestrictedFields('crew', [visit, visit]) as Record<string, unknown>[]
    expect(route).toHaveLength(2)
    expect(route[0]).not.toHaveProperty('revenueMicros')
  })

  it('does not mangle Dates or primitives', () => {
    const at = new Date('2026-08-21T12:00:00Z')
    const out = stripRestrictedFields('crew', { id: 'v1', completedAt: at, hours: 2 }) as {
      completedAt: Date
      hours: number
    }
    expect(out.completedAt).toBeInstanceOf(Date)
    expect(out.completedAt.getTime()).toBe(at.getTime())
    expect(out.hours).toBe(2)
  })

  it('strips for the unbuilt customer role too', () => {
    expect(stripRestrictedFields('customer', visit)).not.toHaveProperty('revenueMicros')
  })
})

describe('assertNoRestrictedFields — the tripwire', () => {
  it('stays silent for office', () => {
    expect(() => assertNoRestrictedFields('office', { revenueMicros: 1n })).not.toThrow()
  })

  it('throws when a crew read path forgot to redact', () => {
    // A programming bug, so it throws rather than returning a Result the caller may ignore
    // (ADR-0003 § 2).
    expect(() => assertNoRestrictedFields('crew', { id: 'v1', revenueMicros: 1n })).toThrow(
      /revenueMicros/,
    )
  })

  it('finds the leak when it is nested', () => {
    expect(() =>
      assertNoRestrictedFields('crew', { property: { customer: { terms: 'net_30' } } }),
    ).toThrow(/terms/)
  })

  it('stays silent on a properly redacted crew payload', () => {
    const safe = stripRestrictedFields('crew', {
      id: 'v1',
      revenueMicros: 1n,
      property: { customer: { terms: 'net_30' } },
    })
    expect(() => assertNoRestrictedFields('crew', safe)).not.toThrow()
  })
})
