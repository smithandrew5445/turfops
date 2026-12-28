// Tests for the master address list (Slice 2, TURF-086, TURF-088).
//
// Everything that decides what is on screen is in `assemblePropertyList`, a pure function, and is
// exercised directly. `@/db/client` is stubbed only for the permission gate and the empty-book guard,
// which would otherwise emit `in ()` and 500 the page.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const results: unknown[][] = []
const calls: string[] = []

function chain(kind: string) {
  calls.push(kind)
  const builder: Record<string, unknown> = {
    then: (onFulfilled: (value: unknown[]) => unknown) =>
      Promise.resolve(results.shift() ?? []).then(onFulfilled),
  }
  for (const method of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy']) builder[method] = () => builder
  return builder
}

vi.mock('@/db/client', () => ({
  db: { select: () => chain('select'), selectDistinctOn: () => chain('distinctOn') },
}))

import { CREW_TONES, groupByCity, propertyListHref } from '@/components/office/property-list-view-model'

const { assemblePropertyList, crewToneFor, getPropertyList, parsePropertyListFilters } =
  await import('./properties-list')

type AssembleInput = Parameters<typeof assemblePropertyList>[0]
type BookRow = AssembleInput['book'][number]

const TODAY = '2026-12-28'
const DEFAULTS = parsePropertyListFilters({})

function row(overrides: Partial<BookRow> = {}): BookRow {
  return {
    id: 'prop-1',
    label: null,
    addressLine1: '1418 Kestrel Ridge Ln',
    addressLine2: null,
    city: 'Larkhaven',
    state: 'MN',
    postalCode: '55369',
    propertyType: 'residential',
    isActive: true,
    customerId: 'cust-1',
    customerName: 'Marge Hollen',
    customerStatus: 'active',
    ...overrides,
  }
}

function assemble(overrides: Partial<AssembleInput>) {
  return assemblePropertyList({
    book: [row()],
    nextVisits: [],
    lastVisits: [],
    filters: DEFAULTS,
    today: TODAY,
    ...overrides,
  })
}

const ids = (list: { rows: readonly { id: string }[] }) => list.rows.map((r) => r.id)

beforeEach(() => {
  results.length = 0
  calls.length = 0
})

describe('filter parsing: a search param is hostile input', () => {
  it('defaults to the serviced properties, by address', () => {
    expect(DEFAULTS).toEqual({ q: null, view: 'serviced', crew: null, sort: 'address', dir: 'asc' })
  })

  it('accepts the real values', () => {
    expect(
      parsePropertyListFilters({ view: 'hold', crew: 'Crew A', sort: 'next', dir: 'desc' }),
    ).toEqual({ q: null, view: 'hold', crew: 'Crew A', sort: 'next', dir: 'desc' })
  })

  it('falls back to the default for anything outside the enums', () => {
    const parsed = parsePropertyListFilters({ view: 'x', sort: 'city; drop table properties', dir: 'up' })
    expect(parsed).toEqual(DEFAULTS)
  })

  it('takes the first of a repeated param, ignores an empty one and rejects an absurd length', () => {
    expect(parsePropertyListFilters({ view: ['hold', 'former'] }).view).toBe('hold')
    expect(parsePropertyListFilters({ q: '  ' }).q).toBeNull()
    expect(parsePropertyListFilters({ q: 'x'.repeat(81), crew: 'x'.repeat(81) })).toEqual(DEFAULTS)
  })

  it('drops the view and crew when searching, because a search covers the whole book', () => {
    const parsed = parsePropertyListFilters({ q: 'ridge', view: 'hold', crew: 'Crew A' })
    expect(parsed).toMatchObject({ q: 'ridge', view: 'serviced', crew: null })
  })
})

describe('links', () => {
  it('leaves defaults out of the URL', () => {
    expect(propertyListHref(DEFAULTS)).toBe('/properties')
  })

  it('leaves the search when a view is chosen, and keeps it when sorting', () => {
    const searching = parsePropertyListFilters({ q: 'ridge' })
    expect(propertyListHref(searching, { view: 'hold', crew: null })).toBe('/properties?view=hold')
    expect(propertyListHref(searching, { sort: 'customer' })).toBe('/properties?q=ridge&sort=customer')
  })
})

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

describe('views', () => {
  const book = [
    row({ id: 'serviced' }),
    row({ id: 'held', customerStatus: 'suspended' }),
    row({ id: 'held-and-archived', customerStatus: 'suspended', isActive: false }),
    row({ id: 'archived', isActive: false }),
    row({ id: 'closed', customerStatus: 'inactive' }),
  ]
  const inView = (view: string) =>
    ids(assemble({ book, filters: parsePropertyListFilters({ view }) })).sort()

  it('shows a held property in the default view rather than hiding it', () => {
    expect(inView('serviced')).toEqual(['held', 'serviced'])
  })

  it('finds every held property under On hold, archived or not (TURF-086)', () => {
    expect(inView('hold')).toEqual(['held', 'held-and-archived'])
  })

  it('puts archived places and closed accounts under No longer serviced', () => {
    expect(inView('former')).toEqual(['archived', 'closed', 'held-and-archived'])
  })

  it('counts each view the same whichever one is open', () => {
    const counts = { serviced: 2, hold: 2, former: 3, bookTotal: 5 }
    for (const filters of [{}, { view: 'hold' }, { q: 'nothing' }]) {
      expect(assemble({ book, filters: parsePropertyListFilters(filters) }).counts).toEqual(counts)
    }
  })
})

describe('search', () => {
  const book = [
    row({ id: 'hollen' }),
    row({ id: 'dental', addressLine1: '880 Market Sq', city: 'Fernhollow', customerName: 'Larkhaven Dental' }),
    row({ id: 'gone', addressLine1: '1902 Shelbourne Rd', customerName: 'Nordgren Trust', isActive: false }),
  ]
  const search = (q: string) => ids(assemble({ book, filters: parsePropertyListFilters({ q }) }))

  it('matches words in any order across address, customer and city', () => {
    expect(search('dental market')).toEqual(['dental'])
    expect(search('FERNHOLLOW')).toEqual(['dental'])
  })

  it('finds a property we no longer service', () => {
    expect(search('shelbourne')).toEqual(['gone'])
  })

  it('treats wildcard characters as text', () => {
    expect(search('%')).toEqual([])
  })
})

describe('visits and crews', () => {
  const visit = (propertyId: string, scheduledDate: string, crewName: string | null) => ({
    propertyId,
    scheduledDate,
    crewName,
  })

  it('prefers the booked visit’s crew to the last one’s', () => {
    const [only] = assemble({
      nextVisits: [visit('prop-1', TODAY, 'Crew B')],
      lastVisits: [visit('prop-1', '2026-12-20', 'Crew A')],
    }).rows
    expect(only).toMatchObject({ nextVisitLabel: 'Today', crew: { name: 'Crew B' } })
  })

  it('says a booked visit has no crew rather than borrowing the last one', () => {
    const [only] = assemble({
      nextVisits: [visit('prop-1', '2026-12-30', null)],
      lastVisits: [visit('prop-1', '2026-12-20', 'Crew A')],
    }).rows
    expect(only).toMatchObject({ nextVisitLabel: 'Wednesday, Dec 30', crew: null })
  })

  it('falls back to the last visit, and names the year of a visit in another one', () => {
    const list = assemble({
      book: [row({ id: 'a' }), row({ id: 'b', addressLine1: '2 Zinnia Way' })],
      nextVisits: [visit('b', '2027-01-04', 'Crew A')],
      lastVisits: [visit('a', '2026-12-20', 'Crew A')],
    })
    expect(list.rows[0]).toMatchObject({
      nextVisitLabel: null,
      lastVisitLabel: 'Last there Dec 20, 2026',
      crew: { name: 'Crew A' },
    })
    expect(list.rows[1]?.nextVisitLabel).toBe('Jan 4, 2027')
  })

  it('says a stop finished today is done rather than giving today’s date', () => {
    const [only] = assemble({ lastVisits: [visit('prop-1', TODAY, 'Crew A')] }).rows
    expect(only?.lastVisitLabel).toBe('Done today')
  })

  it('filters by crew ignoring case, and still offers every crew in the view', () => {
    const list = assemble({
      book: [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'none' })],
      nextVisits: [visit('a', TODAY, 'Crew A'), visit('b', TODAY, 'Crew B')],
      filters: parsePropertyListFilters({ crew: 'crew b' }),
    })
    expect(ids(list)).toEqual(['b'])
    expect(list.crews.map((c) => c.name)).toEqual(['Crew A', 'Crew B'])
  })

  it('sorts by next visit with nothing booked last in both directions', () => {
    const book = [row({ id: 'none' }), row({ id: 'late' }), row({ id: 'soon' })]
    const nextVisits = [visit('late', '2027-01-04', null), visit('soon', TODAY, null)]
    const sorted = (dir: string) =>
      ids(assemble({ book, nextVisits, filters: parsePropertyListFilters({ sort: 'next', dir }) }))
    expect(sorted('asc')).toEqual(['soon', 'late', 'none'])
    expect(sorted('desc')).toEqual(['late', 'soon', 'none'])
  })
})

describe('address order', () => {
  it('goes by town, then street name, then house number as a number', () => {
    const list = assemble({
      book: [
        row({ id: 'commons-480', addressLine1: '480 Ridgeline Commons Dr' }),
        row({ id: 'commons-1000', addressLine1: '1000 Ridgeline Commons Dr' }),
        row({ id: 'birch', addressLine1: '2207 Birch Hollow Way' }),
        row({ id: 'fern', addressLine1: '880 Market Sq', city: 'Fernhollow' }),
      ],
    })
    expect(ids(list)).toEqual(['fern', 'birch', 'commons-480', 'commons-1000'])
    expect(groupByCity(list.rows).map((g) => [g.city, g.rows.length])).toEqual([
      ['Fernhollow', 1],
      ['Larkhaven', 3],
    ])
  })
})

describe('getPropertyList', () => {
  it('returns nothing, and asks the database nothing, without property:read:list', async () => {
    const list = await getPropertyList({ role: 'crew' }, DEFAULTS)
    expect(list.rows).toEqual([])
    expect(list.counts.bookTotal).toBe(0)
    expect(calls).toEqual([])
  })

  it('asks for no visits when the book is empty', async () => {
    results.push([])
    await getPropertyList({ role: 'office' }, DEFAULTS)
    expect(calls).toEqual(['select'])
  })

  it('ships no money-shaped field in the payload', async () => {
    // The whole row is serialized into the RSC payload whether or not it is drawn.
    results.push([row()], [], [])
    const list = await getPropertyList({ role: 'office' }, DEFAULTS, TODAY)
    const keys = Object.keys(list.rows[0] ?? {})
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((k) => /micros|cents|revenue|cost|price|margin/i.test(k))).toEqual([])
  })
})
