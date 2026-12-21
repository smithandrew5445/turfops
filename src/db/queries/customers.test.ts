// Tests for the customer list and record contract (TURF-009).
//
// THE MOST VALUABLE TESTS IN THIS FILE ARE THE FIRST THREE, and none of them is about SQL.
//
// `CUSTOMER_STATUSES`, `CUSTOMER_TYPES`, `PAYMENT_TERMS` and `INVOICE_DELIVERY_METHODS` in the view
// model restate four pgEnums from src/db/schema/customers.ts, because components may not import from
// `@/db/*` (ADR-0001) and a Zod enum needs a runtime array. That duplication is the whole risk in this
// ticket, and it is exactly the risk the ticket already realised once: TURF-009 was WRITTEN against a
// two-value status enum ("active green, suspended red") and the schema now has three, so the third
// would have rendered an unstyled badge and been unfilterable. A value added to the schema and not to
// the view model is an account the operator cannot see the standing of. So the duplication is
// asserted rather than trusted, in both directions and in ORDER.
//
// The DERIVATIONS (the filter parse, the count assembly, the billing-address composition, the LIKE
// escaping) exist nowhere in the database, so if they are wrong nothing else catches them. They are
// exercised directly.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  customerStatus,
  customerType,
  invoiceDelivery,
  paymentTerms,
} from '@/db/schema/customers'
import {
  CUSTOMER_STATUSES,
  CUSTOMER_STATUS_LABEL,
  CUSTOMER_STATUS_MEANING,
  CUSTOMER_STATUS_TONE,
  CUSTOMER_TYPES,
  CUSTOMER_TYPE_LABEL,
  INVOICE_DELIVERY_LABEL,
  INVOICE_DELIVERY_METHODS,
  PAYMENT_TERMS,
  PAYMENT_TERMS_LABEL,
  type CustomerListFilters,
} from '@/components/office/customer-list-view-model'

// A queue of results, consumed in call order by the fake builder below — same shape as
// properties-list.test.ts and equipment-list.test.ts, for the same reason: it reaches the parts of
// getCustomerList that are logic rather than SQL (the permission gate, the count roll-up, the
// bookTotal branch that only fires when searching).
const results: unknown[][] = []
const calls: { grouped: boolean; limited: boolean }[] = []

function chain() {
  const record = { grouped: false, limited: false }
  calls.push(record)
  const settle = () => Promise.resolve(results.shift() ?? [])
  const builder: Record<string, unknown> = {
    from: () => builder,
    leftJoin: () => builder,
    innerJoin: () => builder,
    where: () => builder,
    orderBy: () => builder,
    limit: () => {
      record.limited = true
      return builder
    },
    groupBy: () => {
      record.grouped = true
      return builder
    },
    then: (onFulfilled: (value: unknown[]) => unknown, onRejected?: () => unknown) =>
      settle().then(onFulfilled, onRejected),
  }
  return builder
}

vi.mock('@/db/client', () => ({ db: { select: () => chain() } }))

const {
  assembleCustomerList,
  getCustomerForEdit,
  getCustomerList,
  getCustomerRecord,
  parseCustomerListFilters,
  toBillingAddressLines,
  toLastVisitLabel,
} = await import('./customers')

beforeEach(() => {
  results.length = 0
  calls.length = 0
})

const OFFICE = { role: 'office' } as const
const CREW = { role: 'crew' } as const

const DEFAULT_FILTERS: CustomerListFilters = {
  status: 'all',
  q: null,
  sort: 'name',
  dir: 'asc',
}

// ---------------------------------------------------------------------------
// 1. The enums cannot drift — the tests that matter most
// ---------------------------------------------------------------------------

describe('the view model cannot drift from the schema', () => {
  // THE TEST THAT WOULD HAVE CAUGHT THIS TICKET'S OWN GAP. TURF-009's acceptance criteria name two
  // statuses; the enum has three. If `inactive` were missing from CUSTOMER_STATUSES, the closed
  // account (Nordgren Family Trust) would render an unstyled badge and be unfilterable — and this
  // assertion is what makes that a failing build rather than a screen nobody looks at closely.
  it('lists every customer status the schema has, in order', () => {
    expect([...CUSTOMER_STATUSES]).toEqual([...customerStatus.enumValues])
  })

  it('lists every customer type the schema has, in order', () => {
    expect([...CUSTOMER_TYPES]).toEqual([...customerType.enumValues])
  })

  it('lists every payment term the schema has, in order', () => {
    expect([...PAYMENT_TERMS]).toEqual([...paymentTerms.enumValues])
  })

  it('lists every invoice delivery method the schema has, in order', () => {
    expect([...INVOICE_DELIVERY_METHODS]).toEqual([...invoiceDelivery.enumValues])
  })

  // A label map missing a member is a blank cell on the list; a tone map missing one is an unstyled
  // badge. Both are the failure this ticket found, one level down.
  it('has a label and a tone and a meaning for every status', () => {
    for (const status of customerStatus.enumValues) {
      expect(CUSTOMER_STATUS_LABEL[status]).toBeTruthy()
      expect(CUSTOMER_STATUS_TONE[status]).toBeTruthy()
      expect(CUSTOMER_STATUS_MEANING[status]).toBeTruthy()
    }
  })

  it('has a label for every type, term, and delivery method', () => {
    for (const type of customerType.enumValues) expect(CUSTOMER_TYPE_LABEL[type]).toBeTruthy()
    for (const term of paymentTerms.enumValues) expect(PAYMENT_TERMS_LABEL[term]).toBeTruthy()
    for (const method of invoiceDelivery.enumValues) {
      expect(INVOICE_DELIVERY_LABEL[method]).toBeTruthy()
    }
  })
})

describe('suspended and inactive are visually distinct', () => {
  // JUDGEMENT CALL 3, ENCODED. These are different business facts with opposite consequences —
  // suspended means a crew must not work the account, inactive means we no longer serve it and keep
  // the history. Giving them one shared "not active" grey would collapse that, so the test asserts
  // they differ rather than asserting a specific colour (which would be testing the design token).
  it('gives suspended and inactive different tones', () => {
    expect(CUSTOMER_STATUS_TONE.suspended).not.toBe(CUSTOMER_STATUS_TONE.inactive)
  })

  it('gives suspended the same danger tone the rest of the app uses for it', () => {
    // The property record's contact panel and the field screen both render suspended as `danger`. One
    // fact, one colour, everywhere.
    expect(CUSTOMER_STATUS_TONE.suspended).toBe('danger')
  })

  it('does not label inactive with a word that reads as a synonym of suspended', () => {
    // "Inactive" and "suspended" are near-synonyms in English and opposites here, so the visible label
    // must not be the enum name.
    expect(CUSTOMER_STATUS_LABEL.inactive.toLowerCase()).not.toContain('inactive')
    expect(CUSTOMER_STATUS_LABEL.inactive).toBe('Closed')
  })

  it('states a different consequence for each status', () => {
    const meanings = customerStatus.enumValues.map((status) => CUSTOMER_STATUS_MEANING[status])
    expect(new Set(meanings).size).toBe(meanings.length)
  })
})

// ---------------------------------------------------------------------------
// 2. Filter parsing — a search param is hostile input
// ---------------------------------------------------------------------------

describe('parseCustomerListFilters', () => {
  it('defaults to every account, unsearched, by name ascending', () => {
    expect(parseCustomerListFilters({})).toEqual(DEFAULT_FILTERS)
  })

  it('defaults the status to `all` rather than `active`', () => {
    // Load-bearing: the whole reason the filter exists is that a suspended account must be FINDABLE,
    // and hiding it by default would defeat that.
    expect(parseCustomerListFilters({}).status).toBe('all')
  })

  it('accepts every real status, including the one the ticket forgot', () => {
    for (const status of customerStatus.enumValues) {
      expect(parseCustomerListFilters({ status }).status).toBe(status)
    }
  })

  it('takes the default for an unknown value rather than throwing', () => {
    // A stale bookmark is an ordinary event and a 500 on `?status=nope` is a worse answer than the
    // default.
    expect(parseCustomerListFilters({ status: 'nope' }).status).toBe('all')
    expect(parseCustomerListFilters({ sort: 'nope' }).sort).toBe('name')
    expect(parseCustomerListFilters({ dir: 'sideways' }).dir).toBe('asc')
  })

  it('takes the first value when a param is repeated', () => {
    expect(parseCustomerListFilters({ status: ['suspended', 'active'] }).status).toBe('suspended')
  })

  it('treats an empty or whitespace-only search as not searching', () => {
    // `?q=` and `?q=%20` are both trivially craftable and neither is a search. Null, not '', because
    // '' would put an `ilike '%%'` in the query and a "matching ''" in the summary line.
    expect(parseCustomerListFilters({ q: '' }).q).toBeNull()
    expect(parseCustomerListFilters({ q: '   ' }).q).toBeNull()
    expect(parseCustomerListFilters({ q: undefined }).q).toBeNull()
  })

  it('trims a search term', () => {
    expect(parseCustomerListFilters({ q: '  hoa  ' }).q).toBe('hoa')
  })

  it('keeps a name containing punctuation a whitelist would reject', () => {
    // "Larkhaven Township — Public Works" has an em dash. A character whitelist would refuse to search
    // for a real account with no way forward.
    expect(parseCustomerListFilters({ q: 'Larkhaven — Public' }).q).toBe('Larkhaven — Public')
  })

  it('drops an over-long search rather than binding it', () => {
    expect(parseCustomerListFilters({ q: 'x'.repeat(81) }).q).toBeNull()
    expect(parseCustomerListFilters({ q: 'x'.repeat(80) }).q).toBe('x'.repeat(80))
  })
})

// ---------------------------------------------------------------------------
// 3. The permission gate
// ---------------------------------------------------------------------------

describe('customer:read:list gates the whole book', () => {
  it('returns an empty list for a crew viewer and issues no query', async () => {
    // Crew is FORBIDDEN this permission by a module-load invariant in src/lib/auth/roles.ts. The
    // failure direction is an empty list, never the whole book — and no statement is issued at all,
    // which is what makes this a gate rather than a filter.
    const list = await getCustomerList(CREW, DEFAULT_FILTERS)

    expect(list.rows).toEqual([])
    expect(list.counts.bookTotal).toBe(0)
    expect(calls).toHaveLength(0)
  })

  it('returns null from the record for a crew viewer and issues no query', async () => {
    expect(await getCustomerRecord('any-id', CREW)).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('returns null from the edit read for a viewer without customer:write', async () => {
    // Gated on `customer:write`, not the list read: this is the read that BACKS a write, and a viewer
    // who cannot save should not be handed a populated form.
    expect(await getCustomerForEdit('any-id', CREW)).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// 4. The list query's logic
// ---------------------------------------------------------------------------

const ROW = {
  id: 'c1',
  name: 'Ridgeline Commons HOA',
  type: 'commercial' as const,
  status: 'active' as const,
  billingContactName: 'Gail Sturdivant, Property Manager',
  billingPhone: '(612) 555-0144',
  billingEmail: 'gsturdivant@example.com',
}

describe('getCustomerList', () => {
  it('rolls the grouped status counts into chips and a total', async () => {
    results.push([ROW]) // rows
    results.push([
      { status: 'active', rowCount: '8' },
      { status: 'suspended', rowCount: '1' },
      { status: 'inactive', rowCount: '1' },
    ]) // grouped counts
    results.push([{ customerId: 'c1', rowCount: '3' }]) // property counts

    const list = await getCustomerList(OFFICE, DEFAULT_FILTERS)

    // count(*) arrives from the driver as a STRING; a chip reading "8" and a chip reading NaN are one
    // missing Number() apart.
    expect(list.counts).toEqual({
      total: 10,
      active: 8,
      suspended: 1,
      inactive: 1,
      bookTotal: 10,
    })
  })

  it('skips the extra bookTotal statement when not searching', async () => {
    results.push([ROW])
    results.push([{ status: 'active', rowCount: '10' }])
    results.push([])

    await getCustomerList(OFFICE, DEFAULT_FILTERS)

    // Three statements: rows, grouped counts, property counts. The bookTotal query is the same number
    // as the total when no search narrows it, so issuing it would be a round trip for a known value —
    // and two figures that could disagree.
    expect(calls).toHaveLength(3)
  })

  it('issues a separate unnarrowed count when searching, so bookTotal is not the search total', async () => {
    results.push([ROW]) // rows matching the search
    results.push([{ status: 'active', rowCount: '1' }]) // counts, narrowed by the search
    results.push([{ rowCount: '10' }]) // bookTotal, narrowed by nothing
    results.push([{ customerId: 'c1', rowCount: '3' }])

    const list = await getCustomerList(OFFICE, { ...DEFAULT_FILTERS, q: 'ridgeline' })

    // THE FIGURE THAT TELLS THE TWO EMPTY STATES APART. If bookTotal collapsed to the search total,
    // "nothing matched that search" would render as "no customers yet" and offer to create the first
    // account on a book of ten.
    expect(list.counts.total).toBe(1)
    expect(list.counts.bookTotal).toBe(10)
    expect(calls).toHaveLength(4)
  })

  it('keeps the chip counts unnarrowed by the status filter', async () => {
    results.push([ROW])
    results.push([
      { status: 'active', rowCount: '8' },
      { status: 'suspended', rowCount: '1' },
      { status: 'inactive', rowCount: '1' },
    ])
    results.push([])

    const list = await getCustomerList(OFFICE, { ...DEFAULT_FILTERS, status: 'suspended' })

    // Clicking "Suspended" must not zero the other three chips and strand the operator with no way
    // back to the full list.
    expect(list.counts.active).toBe(8)
    expect(list.counts.inactive).toBe(1)
  })

  it('reports the filters it applied, so the controls cannot disagree with the rows', async () => {
    results.push([])
    results.push([])

    const list = await getCustomerList(OFFICE, { ...DEFAULT_FILTERS, status: 'inactive' })

    expect(list.filters.status).toBe('inactive')
  })

  it('does not query property counts when no customer rows came back', async () => {
    results.push([]) // no rows
    results.push([{ status: 'active', rowCount: '10' }])

    const list = await getCustomerList(OFFICE, { ...DEFAULT_FILTERS, q: 'nobody' })

    expect(list.rows).toEqual([])
    // rows, grouped counts, bookTotal — and NOT a fourth for property counts. An empty search result
    // is a legitimate state and must not cost a pointless round trip.
    expect(calls).toHaveLength(3)
  })
})

// ---------------------------------------------------------------------------
// 5. Assembly — the derivations, reachable without a connection
// ---------------------------------------------------------------------------

const COUNTS = { total: 3, active: 3, suspended: 0, inactive: 0, bookTotal: 3 }

function rowNamed(id: string, name: string) {
  return { ...ROW, id, name }
}

describe('assembleCustomerList', () => {
  it('attaches each customer’s property count', () => {
    const list = assembleCustomerList({
      rows: [rowNamed('c1', 'Ridgeline Commons HOA')],
      countRows: [{ customerId: 'c1', propertyCount: 3 }],
      counts: COUNTS,
      filters: DEFAULT_FILTERS,
    })

    expect(list.rows[0]?.propertyCount).toBe(3)
  })

  it('keeps a customer with no properties, counted as zero', () => {
    // A ROW THAT MUST NOT BE DROPPED. An account opened this morning has no address yet, and it is
    // precisely the row the operator goes looking for ("I made the account, now where do I add the
    // property"). A join-shaped implementation would lose it.
    const list = assembleCustomerList({
      rows: [rowNamed('c9', 'Brand New Account')],
      countRows: [],
      counts: COUNTS,
      filters: DEFAULT_FILTERS,
    })

    expect(list.rows).toHaveLength(1)
    expect(list.rows[0]?.propertyCount).toBe(0)
  })

  it('leaves the SQL name ordering alone when sorting by name', () => {
    // The rows arrive already ordered by the SQL. Re-sorting them here would be a second ordering to
    // keep in agreement with the first.
    const list = assembleCustomerList({
      rows: [rowNamed('c2', 'Fernhollow'), rowNamed('c1', 'Ridgeline')],
      countRows: [
        { customerId: 'c1', propertyCount: 3 },
        { customerId: 'c2', propertyCount: 2 },
      ],
      counts: COUNTS,
      filters: DEFAULT_FILTERS,
    })

    expect(list.rows.map((row) => row.name)).toEqual(['Fernhollow', 'Ridgeline'])
  })

  it('sorts by property count when asked, ascending', () => {
    // The count arrives from a SECOND statement, so ordering by it in the first would order by a
    // column that is not there — which is why this sort is in memory.
    const list = assembleCustomerList({
      rows: [rowNamed('c1', 'Ridgeline'), rowNamed('c2', 'Fernhollow'), rowNamed('c3', 'Marge')],
      countRows: [
        { customerId: 'c1', propertyCount: 3 },
        { customerId: 'c2', propertyCount: 2 },
        { customerId: 'c3', propertyCount: 1 },
      ],
      counts: COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'properties' },
    })

    expect(list.rows.map((row) => row.propertyCount)).toEqual([1, 2, 3])
  })

  it('sorts by property count descending, largest account first', () => {
    const list = assembleCustomerList({
      rows: [rowNamed('c3', 'Marge'), rowNamed('c1', 'Ridgeline'), rowNamed('c2', 'Fernhollow')],
      countRows: [
        { customerId: 'c1', propertyCount: 3 },
        { customerId: 'c2', propertyCount: 2 },
        { customerId: 'c3', propertyCount: 1 },
      ],
      counts: COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'properties', dir: 'desc' },
    })

    expect(list.rows.map((row) => row.name)).toEqual(['Ridgeline', 'Fernhollow', 'Marge'])
  })

  it('breaks a property-count tie alphabetically, ascending, in both directions', () => {
    // Six of the ten seeded accounts have exactly one property. Flipping the name order with `dir`
    // would make those six appear to shuffle for no reason — the direction applies to the count the
    // operator sorted by, not to the tiebreak.
    const rows = [rowNamed('c3', 'Zeta'), rowNamed('c1', 'Alpha'), rowNamed('c2', 'Mid')]
    const countRows = [
      { customerId: 'c1', propertyCount: 1 },
      { customerId: 'c2', propertyCount: 1 },
      { customerId: 'c3', propertyCount: 1 },
    ]

    for (const dir of ['asc', 'desc'] as const) {
      const list = assembleCustomerList({
        rows,
        countRows,
        counts: COUNTS,
        filters: { ...DEFAULT_FILTERS, sort: 'properties', dir },
      })
      expect(list.rows.map((row) => row.name)).toEqual(['Alpha', 'Mid', 'Zeta'])
    }
  })

  it('does not mutate the rows it was given', () => {
    const rows = [rowNamed('c1', 'Ridgeline'), rowNamed('c2', 'Fernhollow')]
    const original = rows.map((row) => row.name)

    assembleCustomerList({
      rows,
      countRows: [],
      counts: COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'properties', dir: 'desc' },
    })

    expect(rows.map((row) => row.name)).toEqual(original)
  })
})

// ---------------------------------------------------------------------------
// 6. The billing address — five nullable columns into renderable lines
// ---------------------------------------------------------------------------

const NO_ADDRESS = {
  billingAddressLine1: null,
  billingAddressLine2: null,
  billingCity: null,
  billingState: null,
  billingPostalCode: null,
}

describe('toBillingAddressLines', () => {
  it('returns nothing when no billing address is recorded', () => {
    // The ORDINARY case, not missing data: most residential customers are billed at the property we
    // service. An empty array is what lets the panel say so rather than render five blanks.
    expect(toBillingAddressLines(NO_ADDRESS)).toEqual([])
  })

  it('composes city, state and ZIP into one mailing-label line', () => {
    expect(
      toBillingAddressLines({
        ...NO_ADDRESS,
        billingAddressLine1: '9 Meridian St',
        billingCity: 'Fishers',
        billingState: 'IN',
        billingPostalCode: '46038',
      }),
    ).toEqual(['9 Meridian St', 'Fishers, IN 46038'])
  })

  it('keeps line two when present', () => {
    expect(
      toBillingAddressLines({
        ...NO_ADDRESS,
        billingAddressLine1: '9 Meridian St',
        billingAddressLine2: 'Suite 400',
        billingCity: 'Fishers',
        billingState: 'IN',
        billingPostalCode: '46038',
      }),
    ).toEqual(['9 Meridian St', 'Suite 400', 'Fishers, IN 46038'])
  })

  it('produces a usable line when only some of city, state and ZIP are known', () => {
    // Each column is independently nullable, and a partial row must not render "Fishers,  ".
    expect(toBillingAddressLines({ ...NO_ADDRESS, billingCity: 'Fishers' })).toEqual(['Fishers'])
    expect(toBillingAddressLines({ ...NO_ADDRESS, billingPostalCode: '46038' })).toEqual(['46038'])
    expect(
      toBillingAddressLines({ ...NO_ADDRESS, billingCity: 'Fishers', billingPostalCode: '46038' }),
    ).toEqual(['Fishers 46038'])
    expect(toBillingAddressLines({ ...NO_ADDRESS, billingState: 'IN' })).toEqual(['IN'])
  })

  it('ignores whitespace-only columns', () => {
    // A column containing '   ' is a blank somebody saved, not a line to render.
    expect(
      toBillingAddressLines({ ...NO_ADDRESS, billingAddressLine1: '   ', billingCity: '  ' }),
    ).toEqual([])
  })

  it('trims the lines it does return', () => {
    expect(
      toBillingAddressLines({ ...NO_ADDRESS, billingAddressLine1: '  9 Meridian St  ' }),
    ).toEqual(['9 Meridian St'])
  })
})

// ---------------------------------------------------------------------------
// 7. Last worked
// ---------------------------------------------------------------------------

describe('toLastVisitLabel', () => {
  it('returns null for a property that has never been worked', () => {
    // A real answer, rendered "Never worked" — and the row that most needs to appear, because a newly
    // added address with no history is exactly what the operator came to check.
    expect(toLastVisitLabel(null)).toBeNull()
  })

  it('formats a calendar date through the one date helper', () => {
    // A 'YYYY-MM-DD' from a `date` column, read in the business timezone — so a visit on the 1st does
    // not render as the previous month for a viewer west of UTC (ADR-0010).
    const label = toLastVisitLabel('2026-08-14')
    expect(label).not.toBeNull()
    expect(label).toContain('14')
  })

  it('returns null rather than "Invalid Date" for an unparseable value', () => {
    expect(toLastVisitLabel('not-a-date')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 8. The record
// ---------------------------------------------------------------------------

const RECORD_ROW = {
  id: 'c1',
  name: 'Larkhaven Township — Public Works',
  status: 'active' as const,
  type: 'government' as const,
  billingContactName: 'Accounts Payable',
  billingEmail: 'ap@example.com',
  billingPhone: '(612) 555-0100',
  billingAddressLine1: '1 Civic Center Dr',
  billingAddressLine2: null,
  billingCity: 'Larkhaven',
  billingState: 'MN',
  billingPostalCode: '55369',
  terms: 'net_60' as const,
  invoiceDeliveryMethod: 'email' as const,
  customerSince: '2023-01-09',
  taxExemptCertificate: 'IN-ST-105-0042871',
}

describe('getCustomerRecord', () => {
  it('returns null for a customer that does not exist', async () => {
    results.push([]) // no row
    expect(await getCustomerRecord('missing', OFFICE)).toBeNull()
    // The properties query is NOT issued for a missing customer.
    expect(calls).toHaveLength(1)
  })

  it('assembles the record with its billing address and properties', async () => {
    results.push([RECORD_ROW])
    results.push([
      {
        id: 'p1',
        label: 'City Hall',
        addressLine1: '1 Civic Center Dr',
        addressLine2: null,
        city: 'Larkhaven',
        state: 'IN',
        postalCode: '46074',
        propertyType: 'municipal',
        isActive: true,
        lastVisitDate: '2026-08-14',
      },
    ])

    const record = await getCustomerRecord('c1', OFFICE)

    expect(record?.name).toBe('Larkhaven Township — Public Works')
    expect(record?.type).toBe('government')
    expect(record?.terms).toBe('net_60')
    expect(record?.billingAddressLines).toEqual(['1 Civic Center Dr', 'Larkhaven, MN 55369'])
    // The certificate is SHOWN, not merely stored: it has to be reproducible on an invoice years
    // later, and only a commercial or government account can carry one.
    expect(record?.taxExemptCertificate).toBe('IN-ST-105-0042871')
    expect(record?.properties).toHaveLength(1)
    expect(record?.properties[0]?.lastVisitLabel).not.toBeNull()
  })

  it('renders customer-since to month precision, not a day', () => {
    // Asserted through the record because the helper is private. "How long have we had them" is never
    // answered as a day.
    results.push([RECORD_ROW])
    results.push([])

    return getCustomerRecord('c1', OFFICE).then((record) => {
      expect(record?.customerSinceLabel).toBe('Customer since January 2023')
    })
  })

  it('leaves customer-since null when the column is null', async () => {
    // An unknown start date is not "since today".
    results.push([{ ...RECORD_ROW, customerSince: null }])
    results.push([])

    const record = await getCustomerRecord('c1', OFFICE)
    expect(record?.customerSinceLabel).toBeNull()
  })

  it('keeps an archived property in the list rather than hiding it', async () => {
    results.push([RECORD_ROW])
    results.push([
      {
        id: 'p1',
        label: null,
        addressLine1: '500 Oak St',
        addressLine2: null,
        city: 'Larkhaven',
        state: 'IN',
        postalCode: '46074',
        propertyType: 'commercial',
        isActive: false,
        lastVisitDate: null,
      },
    ])

    const record = await getCustomerRecord('c1', OFFICE)

    // An address we have stopped servicing is still on the books and still anchors completed-visit
    // history. Dropping it would make the account look smaller than it is.
    expect(record?.properties).toHaveLength(1)
    expect(record?.properties[0]?.isActive).toBe(false)
  })
})

describe('getCustomerForEdit', () => {
  it('turns every null column into an empty string so the form round-trips', async () => {
    results.push([
      {
        ...RECORD_ROW,
        billingContactName: null,
        billingEmail: null,
        billingPhone: null,
        billingAddressLine1: null,
        billingAddressLine2: null,
        billingCity: null,
        billingState: null,
        billingPostalCode: null,
        customerSince: null,
        taxExemptCertificate: null,
      },
    ])

    const values = await getCustomerForEdit('c1', OFFICE)

    // A field the owner never filled in must round-trip as still-empty, not as the literal "null".
    expect(values?.billingEmail).toBe('')
    expect(values?.billingState).toBe('')
    expect(values?.customerSince).toBe('')
    expect(values?.taxExemptCertificate).toBe('')
  })

  it('passes the calendar date through untouched for the date input', async () => {
    results.push([RECORD_ROW])

    const values = await getCustomerForEdit('c1', OFFICE)

    // Deliberately NOT parsed into a Date and re-formatted: that round trip is where a timezone would
    // enter a value that never had one, and `<input type="date">` wants exactly this string.
    expect(values?.customerSince).toBe('2023-01-09')
  })

  it('returns null for a customer that does not exist', async () => {
    results.push([])
    expect(await getCustomerForEdit('missing', OFFICE)).toBeNull()
  })
})
