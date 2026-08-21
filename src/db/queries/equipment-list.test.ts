// Tests for the fleet list contract (Slice 2, TURF-032).
//
// THE MOST VALUABLE TEST IN THIS FILE IS THE FIRST ONE, and it is not about the query.
//
// `EQUIPMENT_CATEGORIES` in the view model restates the 21-value pgEnum from
// src/db/schema/equipment.ts, because components may not import from `@/db/*` (ADR-0001) and a Zod
// enum needs a runtime array. That duplication is the whole risk in this ticket: a category added
// to the schema and not to the view model is a machine the operator CANNOT RECORD — the picker has
// no option for it, so they go back to paper, which is the exact failure TURF-032 exists to fix.
// So the duplication is asserted rather than trusted, in both directions and in ORDER.
//
// The DERIVATIONS (the pure mapper, the group taxonomy, the filter parse) exist nowhere in the
// database, so if they are wrong nothing else catches them. They are exercised directly.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { equipment, equipmentCategory, equipmentStatus } from '@/db/schema/equipment'
import {
  CARRIER_CATEGORIES,
  DECK_CATEGORIES,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_GROUPS,
  EQUIPMENT_CATEGORY_LABEL,
  EQUIPMENT_STATUSES,
  EQUIPMENT_STATUS_LABEL,
  EQUIPMENT_STATUS_TONE,
  categoriesForGroupSlug,
  groupSlug,
  hasDeck,
  isCarrierCategory,
  type EquipmentCategory,
} from '@/components/office/equipment-list-view-model'

// A queue of results, consumed in call order by the fake builder below — same shape as
// properties-list.test.ts, for the same reason: it reaches the parts of getEquipmentList that are
// logic rather than SQL (the permission gate, the count roll-up, the empty-list guard that would
// otherwise emit `in ()` and 500 the page).
const results: unknown[][] = []
const calls: { grouped: boolean }[] = []

function chain() {
  const record = { grouped: false }
  calls.push(record)
  const settle = () => Promise.resolve(results.shift() ?? [])
  const builder: Record<string, unknown> = {
    from: () => builder,
    leftJoin: () => builder,
    innerJoin: () => builder,
    where: () => builder,
    orderBy: () => builder,
    limit: () => builder,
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
  getCarrierOptions,
  getEquipmentForEdit,
  getEquipmentList,
  parseEquipmentListFilters,
  toListRow,
} = await import('./equipment-list')

beforeEach(() => {
  results.length = 0
  calls.length = 0
})

// ---------------------------------------------------------------------------
// 1. The enum cannot drift — the test that matters most
// ---------------------------------------------------------------------------

describe('the category list matches the database enum', () => {
  it('has exactly the 21 values the schema declares, in declaration order', () => {
    // ORDER, not just membership. Postgres orders a pgEnum by DECLARATION POSITION rather than
    // alphabetically, and `equipment_list_idx` leads with (deleted_at, status, category, name) — so
    // the default grouped view's reading order IS this array's order. Reordering the schema enum
    // without reordering here would silently change what the operator sees.
    expect(EQUIPMENT_CATEGORIES).toEqual(equipmentCategory.enumValues)
    expect(EQUIPMENT_CATEGORIES).toHaveLength(21)
  })

  it('has exactly the four lifecycle states the schema declares', () => {
    expect(EQUIPMENT_STATUSES).toEqual(equipmentStatus.enumValues)
    // Named explicitly, because the whole point of the lifecycle over an `is_active` boolean is
    // that `in_repair` exists — collapsing it would make a two-day dealer visit look like a
    // permanent disposal in the right-sizing history.
    expect(EQUIPMENT_STATUSES).toContain('in_repair')
  })

  it('labels every category, so no option can render blank', () => {
    for (const category of EQUIPMENT_CATEGORIES) {
      const label = EQUIPMENT_CATEGORY_LABEL[category]
      expect(label, `no label for ${category}`).toBeTruthy()
    }
  })

  it('labels and tones every status', () => {
    for (const status of EQUIPMENT_STATUSES) {
      expect(EQUIPMENT_STATUS_LABEL[status]).toBeTruthy()
      expect(EQUIPMENT_STATUS_TONE[status]).toBeTruthy()
    }
  })
})

// ---------------------------------------------------------------------------
// 2. The grouping — the ticket's "not a wall of radio buttons"
// ---------------------------------------------------------------------------

describe('the five category groups cover the enum exactly once', () => {
  it('puts every category in exactly one group', () => {
    const seen = new Map<EquipmentCategory, number>()
    for (const group of EQUIPMENT_CATEGORY_GROUPS) {
      for (const category of group.categories) {
        seen.set(category, (seen.get(category) ?? 0) + 1)
      }
    }

    for (const category of EQUIPMENT_CATEGORIES) {
      // A category in the enum but in no group is UNREACHABLE in the picker, which is the same
      // failure as omitting it from the enum copy entirely.
      expect(seen.get(category), `${category} is in no category group`).toBe(1)
    }
    // And nothing invented: a group member that is not an enum value would render an option the
    // server rejects.
    expect(seen.size).toBe(EQUIPMENT_CATEGORIES.length)
  })

  it('ships the five groups the ticket names', () => {
    expect(EQUIPMENT_CATEGORY_GROUPS).toHaveLength(5)
    expect(EQUIPMENT_CATEGORY_GROUPS.map((group) => groupSlug(group.label))).toEqual([
      'mowing',
      'trimming-and-lawn-gear',
      'snow',
      'vehicles-and-carriers',
      'other',
    ])
  })

  it('resolves a known group slug and refuses an unknown one', () => {
    expect(categoriesForGroupSlug('snow')).toEqual([
      'plow',
      'snow_pusher',
      'salt_spreader',
      'snow_blower',
    ])
    // Null rather than an empty array: an empty array would generate `in ()`, a Postgres syntax
    // error, if a caller passed it straight to inArray.
    expect(categoriesForGroupSlug('not-a-group')).toBeNull()
  })
})

describe('carriers and decks', () => {
  it('treats only trucks, trailers and skid steers as carriers', () => {
    expect([...CARRIER_CATEGORIES]).toEqual(['truck', 'trailer', 'skid_steer'])
    expect(isCarrierCategory('trailer')).toBe(true)
    // The form that lets someone mount a truck on a trimmer is the failure this guards.
    expect(isCarrierCategory('trimmer')).toBe(false)
    expect(isCarrierCategory('plow')).toBe(false)
  })

  it('treats only mowers as having a deck', () => {
    // Mirrors the `equipment_deck_width_mowers_only` check. A 52-inch pickup truck is a data-entry
    // error that lands in the middle of the right-sizing report where it is very hard to spot.
    expect([...DECK_CATEGORIES]).toEqual([
      'mower_zero_turn',
      'mower_stander',
      'mower_walk_behind',
      'mower_push',
    ])
    expect(hasDeck('mower_stander')).toBe(true)
    expect(hasDeck('truck')).toBe(false)
  })

  it('agrees with the schema that a deck category is a mower', () => {
    for (const category of EQUIPMENT_CATEGORIES) {
      expect(hasDeck(category)).toBe(category.startsWith('mower_'))
    }
  })
})

// ---------------------------------------------------------------------------
// 3. Filter parsing — a stale bookmark must not 500
// ---------------------------------------------------------------------------

describe('parseEquipmentListFilters', () => {
  it('defaults to the working fleet, grouped by category', () => {
    expect(parseEquipmentListFilters({})).toEqual({
      // `fleet` = active + in_repair. A machine in the shop is still part of the fleet and is the
      // row the office looks at most in July, so it is INSIDE the default rather than beside it.
      status: 'fleet',
      group: null,
      sort: 'category',
      dir: 'asc',
    })
  })

  it('takes the default for every unrecognised value rather than throwing', () => {
    // A hand-typed or bookmarked URL is an ordinary event, and a 500 on `?sort=nope` is a worse
    // answer than the default sort.
    expect(parseEquipmentListFilters({ status: 'nope', sort: 'zzz', dir: 'sideways' })).toEqual({
      status: 'fleet',
      group: null,
      sort: 'category',
      dir: 'asc',
    })
  })

  it('takes the FIRST value of a repeated param, matching the property list', () => {
    // `?status=sold&status=retired` yields an array. Taking the first member rather than rejecting
    // the whole param is deliberate and is `firstParam`'s behaviour on /properties too — a repeated
    // param is almost always a link-building bug, and honouring the first one shows the operator
    // something plausible instead of silently resetting a filter they just clicked. It is safe
    // because the value still has to survive the enum parse.
    expect(parseEquipmentListFilters({ status: ['sold', 'retired'] }).status).toBe('sold')
    // A repeated param whose first member is junk still falls back.
    expect(parseEquipmentListFilters({ status: ['junk', 'sold'] }).status).toBe('fleet')
  })

  it('takes the default for an empty or non-string param', () => {
    // `?status` yields '', which is trivially craftable and is not a value.
    expect(parseEquipmentListFilters({ status: '' }).status).toBe('fleet')
    expect(parseEquipmentListFilters({ status: '   ' }).status).toBe('fleet')
    expect(parseEquipmentListFilters({ status: 42 }).status).toBe('fleet')
    expect(parseEquipmentListFilters({ status: null }).status).toBe('fleet')
  })

  it('accepts every real status and every real group slug', () => {
    for (const status of ['fleet', 'active', 'in_repair', 'sold', 'retired', 'all'] as const) {
      expect(parseEquipmentListFilters({ status }).status).toBe(status)
    }
    expect(parseEquipmentListFilters({ group: 'snow' }).group).toBe('snow')
  })

  it('falls back to all groups for an unknown group slug', () => {
    // Deliberately DIFFERENT from how the property list treats `crew`. A crew is free text on a
    // visit row, so an unknown crew correctly yields an empty list. A category group is a closed
    // set defined in this codebase, so an unknown slug is not a legitimate query at all and
    // returning nothing would look like an empty fleet.
    expect(parseEquipmentListFilters({ group: 'nonsense' }).group).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 4. The row mapper
// ---------------------------------------------------------------------------

/** A DB row as LIST_COLUMNS yields it. Values taken from the real seeded 52" Toro. */
function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'eq-1',
    name: '52" Toro',
    category: 'mower_stander' as const,
    status: 'active' as const,
    make: 'Toro',
    model: 'GrandStand 52',
    year: 2024,
    deckWidthInches: 52,
    purchasePriceMicros: 11_200_000_000n,
    purchaseDate: '2024-03-19',
    divisionName: 'Lawncare',
    carrierId: 'eq-trailer',
    carrierName: 'Mowing trailer',
    carrierCategory: 'trailer' as const,
    ...overrides,
  }
}

describe('toListRow', () => {
  it('formats money on the server and never sends a bigint', () => {
    const row = toListRow(dbRow(), new Map())
    // A bigint cannot be serialized into an RSC payload at all — it throws. And `formatMicros`
    // staying the single renderer of an amount is what keeps two screens from disagreeing about
    // what $11,200 looks like.
    expect(row.purchasePrice).toBe('$11,200.00')
    expect(typeof row.purchasePrice).toBe('string')
  })

  it('keeps an unrecorded price null rather than rendering $0.00', () => {
    // The owner genuinely does not remember what a six-year-old trimmer cost, which is why the
    // column is nullable. A zero would be summed into a fleet-value total as a real measurement by
    // the first person who writes one.
    const row = toListRow(dbRow({ purchasePriceMicros: null }), new Map())
    expect(row.purchasePrice).toBeNull()
  })

  it('resolves a carrier when the left join matched', () => {
    const row = toListRow(dbRow(), new Map())
    expect(row.carrier).toEqual({
      id: 'eq-trailer',
      name: 'Mowing trailer',
      category: 'trailer',
    })
  })

  it('reads a free-standing machine as a null carrier, not as missing data', () => {
    // IT IS AUGUST. The plows are off the trucks and on a stand in the shop, so the seeded 9'
    // V-plow and 8' straight blade both have a null parent and that is the TRUE state. Nothing may
    // treat it as incomplete.
    const row = toListRow(
      dbRow({
        name: "9' V-plow",
        category: 'plow',
        deckWidthInches: null,
        carrierId: null,
        carrierName: null,
        carrierCategory: null,
      }),
      new Map(),
    )
    expect(row.carrier).toBeNull()
  })

  it('attaches the count of machines riding on this one', () => {
    const row = toListRow(
      dbRow({ id: 'eq-trailer', name: 'Mowing trailer', category: 'trailer' }),
      // Four, which is the real seeded number on the Mowing trailer: the 52" Toro, the 36"
      // walk-behind, the Stihl trimmer and the backpack blower.
      new Map([['eq-trailer', 4]]),
    )
    expect(row.attachmentCount).toBe(4)
  })

  it('defaults the attachment count to zero rather than undefined', () => {
    expect(toListRow(dbRow(), new Map()).attachmentCount).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 5. The permission gate — the failure direction is an empty list
// ---------------------------------------------------------------------------

describe('the fleet list is office-only', () => {
  it('returns an empty list and issues NO statement for a crew viewer', async () => {
    const list = await getEquipmentList(
      { role: 'crew' },
      parseEquipmentListFilters({}),
    )
    expect(list.rows).toEqual([])
    expect(list.counts.fleetTotal).toBe(0)
    // NOT A THROW, and never the fleet with its purchase prices. Zero statements is the assertion
    // that matters: the gate is before the query, so a crew caller cannot even cause a read.
    expect(calls).toHaveLength(0)
  })

  it('returns an empty list for the unenabled customer role', async () => {
    const list = await getEquipmentList({ role: 'customer' }, parseEquipmentListFilters({}))
    expect(list.rows).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('offers no carrier options to a crew viewer', async () => {
    expect(await getCarrierOptions({ role: 'crew' })).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('returns null from the edit loader for a crew viewer', async () => {
    expect(await getEquipmentForEdit({ role: 'crew' }, 'eq-1')).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// 6. The count roll-up and the empty-list guard
// ---------------------------------------------------------------------------

describe('getEquipmentList for an office viewer', () => {
  it('rolls the grouped status counts up, coercing the driver strings', async () => {
    results.push([dbRow()]) // the rows
    results.push([
      // count(*) arrives from the driver as a STRING. Summing these without Number() yields
      // '0141' rather than 15.
      { status: 'active', rowCount: '14' },
      { status: 'in_repair', rowCount: '1' },
      { status: 'sold', rowCount: '1' },
    ])
    results.push([]) // attachment counts

    const list = await getEquipmentList({ role: 'office' }, parseEquipmentListFilters({}))

    expect(list.counts.active).toBe(14)
    expect(list.counts.inRepair).toBe(1)
    expect(list.counts.sold).toBe(1)
    expect(list.counts.retired).toBe(0)
    // fleetTotal ignores every filter — its one job is to tell "no equipment yet" from "your
    // filters matched nothing", which a filtered count cannot do because it is 0 for both. 16 is
    // the real seeded fleet size.
    expect(list.counts.fleetTotal).toBe(16)
    expect(list.counts.shown).toBe(1)
  })

  it('groups the count statement and not the row statement', async () => {
    results.push([dbRow()])
    results.push([{ status: 'active', rowCount: '1' }])
    results.push([])
    await getEquipmentList({ role: 'office' }, parseEquipmentListFilters({}))
    expect(calls[0]?.grouped).toBe(false)
    expect(calls[1]?.grouped).toBe(true)
  })

  it('skips the attachment-count statement entirely for an empty fleet', async () => {
    results.push([]) // no rows
    results.push([]) // no counts

    const list = await getEquipmentList({ role: 'office' }, parseEquipmentListFilters({}))

    expect(list.rows).toEqual([])
    // TWO statements, not three. `inArray` with an empty list generates `in ()`, which is a
    // Postgres syntax error — and an empty fleet is a legitimate first-run state, so it must not
    // be a 500 on the screen whose empty state is the whole point.
    expect(calls).toHaveLength(2)
  })

  it('reports back the filters it applied', async () => {
    results.push([])
    results.push([])
    const filters = parseEquipmentListFilters({ status: 'sold', group: 'snow', dir: 'desc' })
    const list = await getEquipmentList({ role: 'office' }, filters)
    // The filter bar renders from THIS, not from the raw URL, so a rejected param cannot leave the
    // controls disagreeing with the rows.
    expect(list.filters).toEqual(filters)
  })
})

// ---------------------------------------------------------------------------
// 7. The columns the schema promises are the columns we read
// ---------------------------------------------------------------------------

describe('the schema still carries what this screen reads', () => {
  it('has no hourly ownership cost column, and must not grow one', () => {
    // ADR-0014. `hourly_ownership_cost_micros` would be price ÷ guessed service life ÷ guessed
    // annual hours — three guesses erring in the SAME direction, whose 2-3x error range flips the
    // very decision the column existed to inform, rendered to six decimal places of apparent
    // authority. If this test fails, someone added it back; read the ADR before deleting the test.
    const columns = Object.keys(equipment)
    expect(columns).not.toContain('hourlyOwnershipCostMicros')
    expect(columns.some((column) => /hourly/i.test(column))).toBe(false)
    // The two acquisition facts the owner genuinely has stayed.
    expect(columns).toContain('purchasePriceMicros')
    expect(columns).toContain('purchaseDate')
  })

  it('still carries the carrier column the whole relationship rests on', () => {
    expect(Object.keys(equipment)).toContain('parentEquipmentId')
  })
})
