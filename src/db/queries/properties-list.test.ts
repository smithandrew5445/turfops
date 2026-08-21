// Tests for the master address list (Slice 2).
//
// Two things are worth testing here and they are tested differently.
//
// The DERIVATIONS — crew colour, the unassigned case, the crew filter and sort, the chip set —
// exist nowhere in the database, so if they are wrong nothing else catches it. They live in
// pure functions and are exercised directly.
//
// The QUERY needs a connection, so `@/db/client` is stubbed with a fake builder the way
// properties.test.ts stubs its row query. What that buys is the parts of getPropertyList that
// are logic rather than SQL: the permission gate, the count roll-up, and the empty-list guard
// that would otherwise emit `in ()` and 500 the page.

import { beforeEach, describe, expect, it, vi } from 'vitest'

// A queue of results, consumed in call order by the fake builder below. Each entry is what one
// statement resolves to.
const results: unknown[][] = []
const calls: { kind: 'select' | 'distinctOn'; grouped: boolean }[] = []

function chain(kind: 'select' | 'distinctOn') {
  const record = { kind, grouped: false }
  calls.push(record)

  const settle = () => Promise.resolve(results.shift() ?? [])

  const builder: Record<string, unknown> = {
    from: () => builder,
    innerJoin: () => builder,
    // `getCrewByProperty` LEFT joins `crews` since TURF-031 — left rather than inner so a visit
    // with no crew still wins the DISTINCT ON and reads "Unassigned".
    leftJoin: () => builder,
    where: () => builder,
    orderBy: () => builder,
    groupBy: () => {
      record.grouped = true
      return builder
    },
    // Thenable, so both `await builder` and `builder.then(fn)` work — getCrewByProperty uses
    // the latter.
    then: (onFulfilled: (value: unknown[]) => unknown, onRejected?: () => unknown) =>
      settle().then(onFulfilled, onRejected),
  }
  return builder
}

vi.mock('@/db/client', () => ({
  db: {
    select: () => chain('select'),
    selectDistinctOn: () => chain('distinctOn'),
  },
}))

// The tone list lives with the swatch classes it renders through, in the view model both layers
// are allowed to import (eslint.config.mjs forbids components importing @/db/*).
import { CREW_TONES } from '@/components/office/property-list-view-model'

const { assemblePropertyList, crewToneFor, getPropertyList, parsePropertyListFilters } =
  await import('./properties-list')

type PropertyList = Awaited<ReturnType<typeof getPropertyList>>
type DbRow = PropertyList['rows'][number]

const OFFICE = { role: 'office' as const }
const CREW = { role: 'crew' as const }

const DEFAULT_FILTERS = parsePropertyListFilters({})

function row(overrides: Partial<Omit<DbRow, 'crew'>> = {}): Omit<DbRow, 'crew'> {
  return {
    id: 'prop-1',
    label: null,
    addressLine1: '1418 Kestrel Ridge Ln',
    addressLine2: null,
    city: 'Westfield',
    state: 'IN',
    postalCode: '46074',
    propertyType: 'residential',
    isActive: true,
    customerId: 'cust-1',
    customerName: 'Marge Hollen',
    customerStatus: 'active',
    ...overrides,
  }
}

const ZERO_COUNTS = { total: 0, active: 0, suspended: 0, inactive: 0, bookTotal: 0 }

beforeEach(() => {
  results.length = 0
  calls.length = 0
})

// ---------------------------------------------------------------------------

describe('filter parsing — a search param is hostile input', () => {
  it('defaults to every account and only properties we still service', () => {
    expect(parsePropertyListFilters({})).toEqual({
      account: 'all',
      service: 'active',
      crew: null,
      sort: 'address',
      dir: 'asc',
    })
  })

  it('accepts the real values', () => {
    expect(
      parsePropertyListFilters({
        account: 'suspended',
        service: 'all',
        crew: 'Crew B',
        sort: 'customer',
        dir: 'desc',
      }),
    ).toEqual({
      account: 'suspended',
      service: 'all',
      crew: 'Crew B',
      sort: 'customer',
      dir: 'desc',
    })
  })

  it('falls back to the default for a value outside the enum rather than throwing', () => {
    // A stale bookmark or a hand-edited URL is an ordinary event. A 500 on ?sort=nope is a
    // worse answer than the default sort.
    const filters = parsePropertyListFilters({
      account: 'deleted',
      service: 'everything',
      sort: 'revenue',
      dir: 'sideways',
    })
    expect(filters.account).toBe('all')
    expect(filters.service).toBe('active')
    expect(filters.sort).toBe('address')
    expect(filters.dir).toBe('asc')
  })

  it('does not accept a SQL fragment as a sort', () => {
    // Nothing from the URL is interpolated into SQL, and this is the assertion that keeps it
    // that way: the sort can only ever be one of three literals.
    const filters = parsePropertyListFilters({ sort: 'city; drop table properties' })
    expect(filters.sort).toBe('address')
  })

  it('takes the first value of a repeated param and ignores an empty one', () => {
    // ?account=a&account=b arrives as an array, ?account= as ''. Neither is a value.
    expect(parsePropertyListFilters({ account: ['suspended', 'active'] }).account).toBe('suspended')
    expect(parsePropertyListFilters({ crew: '' }).crew).toBeNull()
    expect(parsePropertyListFilters({ crew: '   ' }).crew).toBeNull()
    expect(parsePropertyListFilters({ account: [] }).account).toBe('all')
    expect(parsePropertyListFilters({ sort: 42 }).sort).toBe('address')
  })

  it('rejects an absurdly long crew label', () => {
    expect(parsePropertyListFilters({ crew: 'x'.repeat(500) }).crew).toBeNull()
  })
})

// ---------------------------------------------------------------------------

describe('crew colour', () => {
  it('gives the same crew the same tone every time', () => {
    // The whole requirement. A crew whose colour changes between page loads is useless.
    const first = crewToneFor('Crew A')
    for (let i = 0; i < 50; i += 1) expect(crewToneFor('Crew A')).toBe(first)
  })

  it('does not depend on which other crews exist', () => {
    // The obvious "sort the crews present and index into a palette" recolours everyone when a
    // new crew appears. This is the assertion that forbids that implementation: the tone is a
    // function of the name alone.
    const before = crewToneFor('Crew B')
    crewToneFor('Crew A')
    crewToneFor('Mike + Dev')
    crewToneFor('Snow 1')
    expect(crewToneFor('Crew B')).toBe(before)
  })

  it('treats case and spacing differences as one crew', () => {
    // assigned_crew is free text until the crew table lands, so "crew a" is reachable.
    expect(crewToneFor('crew a')).toBe(crewToneFor('Crew A'))
    expect(crewToneFor('  Crew   A ')).toBe(crewToneFor('Crew A'))
  })

  it('always returns a real design token', () => {
    for (const name of ['Crew A', 'Crew B', 'Crew C', 'Mike + Dev', 'Snow 1', '', 'ω']) {
      expect(CREW_TONES).toContain(crewToneFor(name))
    }
  })

  it('spreads a handful of crews across more than one tone', () => {
    // Not a distribution guarantee — a collision is acceptable because the crew NAME always
    // renders beside the swatch. This only catches a hash that has collapsed to a constant.
    const tones = new Set(['Crew A', 'Crew B', 'Crew C', 'Crew D'].map(crewToneFor))
    expect(tones.size).toBeGreaterThan(1)
  })
})

// ---------------------------------------------------------------------------

describe('crew attribution', () => {
  it('colour-codes a row by the crew on its latest visit', () => {
    const list = assemblePropertyList({
      rows: [row()],
      crewRows: [{ propertyId: 'prop-1', assignedCrew: 'Crew A' }],
      counts: ZERO_COUNTS,
      filters: DEFAULT_FILTERS,
    })
    expect(list.rows[0]?.crew).toEqual({ name: 'Crew A', tone: crewToneFor('Crew A') })
  })

  it('reports null rather than a colour when no visit names a crew', () => {
    // A brand-new property has no crew yet. Null is a real answer the screen renders as
    // "Unassigned" — not an uncoloured blank.
    const list = assemblePropertyList({
      rows: [row()],
      crewRows: [],
      counts: ZERO_COUNTS,
      filters: DEFAULT_FILTERS,
    })
    expect(list.rows[0]?.crew).toBeNull()
  })

  it('ignores a blank crew label', () => {
    const list = assemblePropertyList({
      rows: [row()],
      crewRows: [{ propertyId: 'prop-1', assignedCrew: '   ' }],
      counts: ZERO_COUNTS,
      filters: DEFAULT_FILTERS,
    })
    expect(list.rows[0]?.crew).toBeNull()
  })

  it('offers one chip per crew, deduplicated across spellings and sorted', () => {
    const list = assemblePropertyList({
      rows: [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })],
      crewRows: [
        { propertyId: 'a', assignedCrew: 'Crew B' },
        { propertyId: 'b', assignedCrew: 'crew b' },
        { propertyId: 'c', assignedCrew: 'Crew A' },
      ],
      counts: ZERO_COUNTS,
      filters: DEFAULT_FILTERS,
    })
    expect(list.crews.map((c) => c.name)).toEqual(['Crew A', 'Crew B'])
  })

  it('keeps every crew chip visible while one crew is selected', () => {
    // Chips derived from the filtered rows would disappear as soon as one was clicked, which
    // is a filter the operator cannot get back out of.
    const list = assemblePropertyList({
      rows: [row({ id: 'a' }), row({ id: 'b' })],
      crewRows: [
        { propertyId: 'a', assignedCrew: 'Crew A' },
        { propertyId: 'b', assignedCrew: 'Crew B' },
      ],
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, crew: 'Crew A' },
    })
    expect(list.rows).toHaveLength(1)
    expect(list.crews.map((c) => c.name)).toEqual(['Crew A', 'Crew B'])
  })

  it('filters by crew case-insensitively and excludes unassigned rows', () => {
    const list = assemblePropertyList({
      rows: [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'unassigned' })],
      crewRows: [
        { propertyId: 'a', assignedCrew: 'Crew A' },
        { propertyId: 'b', assignedCrew: 'Crew B' },
      ],
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, crew: 'crew a' },
    })
    expect(list.rows.map((r) => r.id)).toEqual(['a'])
  })

  it('returns nothing for a crew nobody is called', () => {
    const list = assemblePropertyList({
      rows: [row()],
      crewRows: [{ propertyId: 'prop-1', assignedCrew: 'Crew A' }],
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, crew: 'Crew Z' },
    })
    expect(list.rows).toEqual([])
    // The counts and chips still describe the book of business, so the operator can see what
    // they actually have and clear the filter.
    expect(list.crews.map((c) => c.name)).toEqual(['Crew A'])
  })
})

// ---------------------------------------------------------------------------

describe('sorting by crew', () => {
  const rows = [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'none' })]
  const crewRows = [
    { propertyId: 'a', assignedCrew: 'Crew B' },
    { propertyId: 'b', assignedCrew: 'Crew A' },
  ]

  it('orders by crew name ascending', () => {
    const list = assemblePropertyList({
      rows,
      crewRows,
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'crew' },
    })
    expect(list.rows.map((r) => r.id)).toEqual(['b', 'a', 'none'])
  })

  it('puts unassigned properties last in BOTH directions', () => {
    // "No crew yet" is the absence of a crew, not a name that sorts before "Crew A". A
    // descending sort opening with a block of blanks buries what the sort was for.
    const descending = assemblePropertyList({
      rows,
      crewRows,
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'crew', dir: 'desc' },
    })
    expect(descending.rows.map((r) => r.id)).toEqual(['a', 'b', 'none'])
  })

  it('leaves the SQL ordering alone for any other sort', () => {
    // address and customer are ordered in SQL; re-sorting here would be a second ordering to
    // keep in agreement with the first.
    const list = assemblePropertyList({
      rows,
      crewRows,
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'address' },
    })
    expect(list.rows.map((r) => r.id)).toEqual(['a', 'b', 'none'])
  })

  it('preserves the SQL ordering between two properties on the same crew', () => {
    const list = assemblePropertyList({
      rows: [row({ id: 'first' }), row({ id: 'second' })],
      crewRows: [
        { propertyId: 'first', assignedCrew: 'Crew A' },
        { propertyId: 'second', assignedCrew: 'Crew A' },
      ],
      counts: ZERO_COUNTS,
      filters: { ...DEFAULT_FILTERS, sort: 'crew' },
    })
    expect(list.rows.map((r) => r.id)).toEqual(['first', 'second'])
  })
})

// ---------------------------------------------------------------------------

describe('the two status axes stay separate', () => {
  it('keeps a suspended account on the list rather than hiding it', () => {
    // Slice 2's point: the office needs to SEE which accounts must not be worked. Hiding them
    // by default would defeat the reason the filter exists.
    const list = assemblePropertyList({
      rows: [row({ customerStatus: 'suspended' })],
      crewRows: [],
      counts: { total: 1, active: 0, suspended: 1, inactive: 0, bookTotal: 1 },
      filters: DEFAULT_FILTERS,
    })
    expect(list.rows[0]?.customerStatus).toBe('suspended')
  })

  it('carries an account status and a service flag as two independent fields', () => {
    // One customer can be active while one of their six properties is not serviced any more.
    // A single merged "status" control gets exactly this row wrong.
    const list = assemblePropertyList({
      rows: [row({ customerStatus: 'active', isActive: false })],
      crewRows: [],
      counts: ZERO_COUNTS,
      filters: DEFAULT_FILTERS,
    })
    expect(list.rows[0]?.customerStatus).toBe('active')
    expect(list.rows[0]?.isActive).toBe(false)
  })
})

// ---------------------------------------------------------------------------

describe('no money on the list row', () => {
  it('ships no money-shaped field in the payload', () => {
    // A Server Component that renders a subset still serializes the whole object into the RSC
    // payload (docs/security-baseline.md § 1), so the SELECT is the boundary. Revenue on a list
    // row is also meaningless without a period, which is a Slice 6 decision.
    const list = assemblePropertyList({
      rows: [row()],
      crewRows: [],
      counts: ZERO_COUNTS,
      filters: DEFAULT_FILTERS,
    })
    const keys = Object.keys(list.rows[0] ?? {})
    expect(keys.filter((k) => /micros|cents|revenue|cost|price|margin/i.test(k))).toEqual([])
  })
})

// ---------------------------------------------------------------------------

describe('getPropertyList', () => {
  it('returns an empty list for a role without property:read:list', async () => {
    // Crew is forbidden this permission by a module-load invariant (roles.ts). The failure
    // direction is an empty list, never the whole book — and no statement is issued at all.
    const list = await getPropertyList(CREW, DEFAULT_FILTERS)
    expect(list.rows).toEqual([])
    expect(list.counts).toEqual(ZERO_COUNTS)
    expect(calls).toEqual([])
  })

  it('rolls the per-status counts up into a total', async () => {
    results.push(
      [row({ id: 'a' }), row({ id: 'b', customerStatus: 'suspended' })],
      [
        { status: 'active', isActive: true, rowCount: '1' },
        { status: 'suspended', isActive: true, rowCount: '2' },
      ],
      [{ propertyId: 'a', assignedCrew: 'Crew A' }],
    )
    const list = await getPropertyList(OFFICE, DEFAULT_FILTERS)
    // count(*) arrives from the driver as a string; a silent NaN here would blank every chip.
    expect(list.counts).toEqual({
      total: 3,
      active: 1,
      suspended: 2,
      inactive: 0,
      bookTotal: 3,
    })
    expect(list.rows[0]?.crew?.name).toBe('Crew A')
    expect(list.rows[1]?.crew).toBeNull()
  })

  it('counts the chips within the service scope but the book across both axes', async () => {
    // The default scope is serviced properties only, so the archived row must not inflate the
    // chips — but it IS part of the book, and bookTotal is what tells "no properties yet" from
    // "your filters matched nothing". Conflating the two shows the wrong empty state.
    results.push(
      [row()],
      [
        { status: 'active', isActive: true, rowCount: '4' },
        { status: 'active', isActive: false, rowCount: '7' },
      ],
      [],
    )
    const list = await getPropertyList(OFFICE, DEFAULT_FILTERS)
    expect(list.counts.active).toBe(4)
    expect(list.counts.total).toBe(4)
    expect(list.counts.bookTotal).toBe(11)
  })

  it('recounts the chips for the archived scope', async () => {
    results.push(
      [row({ isActive: false })],
      [
        { status: 'active', isActive: true, rowCount: '4' },
        { status: 'active', isActive: false, rowCount: '7' },
      ],
      [],
    )
    const list = await getPropertyList(OFFICE, parsePropertyListFilters({ service: 'inactive' }))
    expect(list.counts.active).toBe(7)
    expect(list.counts.bookTotal).toBe(11)
  })

  it('counts both scopes when the service filter is off', async () => {
    results.push(
      [row()],
      [
        { status: 'active', isActive: true, rowCount: '4' },
        { status: 'suspended', isActive: false, rowCount: '7' },
      ],
      [],
    )
    const list = await getPropertyList(OFFICE, parsePropertyListFilters({ service: 'all' }))
    expect(list.counts).toEqual({
      total: 11,
      active: 4,
      suspended: 7,
      inactive: 0,
      bookTotal: 11,
    })
  })

  it('reports an empty book as bookTotal 0, distinct from a filter that matched nothing', async () => {
    results.push([], [])
    const emptyBook = await getPropertyList(OFFICE, DEFAULT_FILTERS)
    expect(emptyBook.counts.bookTotal).toBe(0)

    results.push([], [{ status: 'active', isActive: true, rowCount: '9' }])
    const noMatches = await getPropertyList(
      OFFICE,
      parsePropertyListFilters({ account: 'suspended' }),
    )
    expect(noMatches.rows).toEqual([])
    // Same zero rows, different situation — and the screen shows a different empty state.
    expect(noMatches.counts.bookTotal).toBe(9)
  })

  it('groups the count statement rather than counting in memory', async () => {
    results.push([row()], [{ status: 'active', isActive: true, rowCount: '1' }], [])
    await getPropertyList(OFFICE, DEFAULT_FILTERS)
    expect(calls.map((c) => `${c.kind}${c.grouped ? ':grouped' : ''}`)).toEqual([
      'select',
      'select:grouped',
      'distinctOn',
    ])
  })

  it('issues no crew statement when no property matched', async () => {
    // `inArray` on an empty list generates `in ()`, which is a Postgres syntax error. An empty
    // page is legitimate — every property archived, or a crew filter with no hits — so it must
    // not be a 500.
    results.push([], [])
    const list = await getPropertyList(OFFICE, DEFAULT_FILTERS)
    expect(list.rows).toEqual([])
    expect(calls.filter((c) => c.kind === 'distinctOn')).toEqual([])
  })

  it('echoes the filters it applied back to the caller', async () => {
    results.push([], [])
    const filters = parsePropertyListFilters({ account: 'suspended', sort: 'customer' })
    const list = await getPropertyList(OFFICE, filters)
    // The screen builds its filter links from this rather than re-reading the URL, so a
    // rejected param cannot leave the controls disagreeing with the rows.
    expect(list.filters).toEqual(filters)
  })
})
