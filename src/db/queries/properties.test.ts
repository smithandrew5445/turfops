// Tests for the property-record mapper — the seam between conduit's row query and palette's
// view model. The derived figures are the point: they exist nowhere in the database, so if
// they are wrong nothing else catches it.
//
// The row query itself is not exercised here (it needs a database). These tests drive the
// pure derivation functions through the mapper's public surface by stubbing the query.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PropertyActivityThread, PropertyActivityVisit } from './property-activity'

const getPropertyActivityThread = vi.hoisted(() => vi.fn())

vi.mock('./property-activity', () => ({
  // Real value, not a stand-in: activity-history.ts derives its default page from it.
  ACTIVITY_THREAD_LIMIT: 25,
  getPropertyActivityThread,
  getPhotosForVisits: vi.fn(),
}))

const { getPropertyRecord } = await import('./properties')

const OFFICE = { role: 'office' as const }

function property(
  overrides: Partial<PropertyActivityThread['property']> = {},
): PropertyActivityThread['property'] {
  return {
    id: 'prop-1',
    label: null,
    addressLine1: '1418 Kestrel Ridge Ln',
    addressLine2: null,
    city: 'Larkhaven',
    state: 'IN',
    postalCode: '46074',
    latitude: '47.552000',
    longitude: '-89.914000',
    type: 'residential',
    turfAreaSqft: 8400,
    estimatedServiceMinutes: 45,
    crewNotes: null,
    gateDetails: null,
    obstacles: null,
    slopeNotes: null,
    parkingNotes: null,
    requiresAccessCode: false,
    hasAnimalWarning: false,
    isNoSalt: false,
    noSaltAlternative: 'none',
    snowPileRestrictions: null,
    routeSortOrder: 3,
    isActive: true,
    customerId: 'cust-1',
    customerName: 'Marge Hollen',
    customerStatus: 'active',
    customerPhone: '317-555-0142',
    customerEmail: 'marge.hollen@example.com',
    customerSince: '2019-04-08',
    ...overrides,
  }
}

function visit(overrides: Partial<PropertyActivityVisit> = {}): PropertyActivityVisit {
  return {
    id: 'visit-1',
    scheduledDate: '2026-08-14',
    status: 'complete',
    serviceType: 'mowing',
    divisionName: 'Lawncare',
    assignedCrew: 'Crew A',
    arrivalAt: new Date('2026-08-14T13:12:00Z'),
    departureAt: new Date('2026-08-14T13:58:00Z'),
    laborHours: '0.77',
    equipmentUsed: null,
    crewNote: null,
    whoWasHere: null,
    completedAt: new Date('2026-08-14T13:58:00Z'),
    skipReason: null,
    skipNote: null,
    isBillable: null,
    cancelReason: null,
    cancelNote: null,
    rescheduledToVisitId: null,
    accumulationInches: null,
    materialsUsed: null,
    photos: [],
    assists: [],
    ...overrides,
  }
}

function thread(
  visits: PropertyActivityVisit[],
  propOverrides = {},
  limit = 25,
): PropertyActivityThread {
  return { property: property(propOverrides), visits, limit }
}

beforeEach(() => {
  getPropertyActivityThread.mockReset()
})

describe('getPropertyRecord', () => {
  it('returns null when the property does not exist or is not visible', async () => {
    getPropertyActivityThread.mockResolvedValue(null)
    expect(await getPropertyRecord('missing', OFFICE)).toBeNull()
  })
})

describe('average actual service time (CORRECTION 2)', () => {
  it('averages the arrival-to-departure span of completed visits', async () => {
    // 46 min and 52 min -> 49
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({ id: 'a' }),
        visit({
          id: 'b',
          arrivalAt: new Date('2026-08-07T13:00:00Z'),
          departureAt: new Date('2026-08-07T13:52:00Z'),
        }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.property.serviceTime.averageActualMinutes).toBe(49)
    expect(record?.property.serviceTime.sampleSize).toBe(2)
  })

  it('reports the estimate and the actual as two separate numbers', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    // The wireframe's single "Mow time: 45 min" conflated these. They must not collapse.
    expect(record?.property.serviceTime.estimatedMinutes).toBe(45)
    expect(record?.property.serviceTime.averageActualMinutes).toBe(46)
  })

  it('is null with sample size 0 before any history exists', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit({ status: 'scheduled' })]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.property.serviceTime.averageActualMinutes).toBeNull()
    expect(record?.property.serviceTime.sampleSize).toBe(0)
  })

  it('excludes a bad span rather than averaging it in', async () => {
    // A departure before its arrival is corrupt data, not a fast crew. Averaging it would
    // drag down a figure that quotes get built from.
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({ id: 'good' }),
        visit({
          id: 'reversed',
          arrivalAt: new Date('2026-08-07T14:00:00Z'),
          departureAt: new Date('2026-08-07T13:00:00Z'),
        }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.property.serviceTime.sampleSize).toBe(1)
    expect(record?.property.serviceTime.averageActualMinutes).toBe(46)
  })

  it('ignores a span longer than a day', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          id: 'stuck',
          arrivalAt: new Date('2026-08-07T13:00:00Z'),
          departureAt: new Date('2026-08-09T13:00:00Z'),
        }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.property.serviceTime.sampleSize).toBe(0)
  })
})

describe('load-earlier affordance', () => {
  it('offers it when the thread came back full', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread(Array.from({ length: 25 }, (_, i) => visit({ id: `v${i}` })), {}, 25),
    )
    expect((await getPropertyRecord('prop-1', OFFICE))?.hasEarlierActivity).toBe(true)
  })

  it('hides it on a partial page', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()], {}, 25))
    expect((await getPropertyRecord('prop-1', OFFICE))?.hasEarlierActivity).toBe(false)
  })

  it("respects the limit the QUERY used, not a duplicated literal", async () => {
    // The mapper previously compared against a hardcoded 25. A caller passing its own limit
    // would then either hide the button over a full page or offer it over a partial one.
    getPropertyActivityThread.mockResolvedValue(
      thread(Array.from({ length: 5 }, (_, i) => visit({ id: `v${i}` })), {}, 5),
    )
    expect((await getPropertyRecord('prop-1', OFFICE))?.hasEarlierActivity).toBe(true)

    getPropertyActivityThread.mockResolvedValue(
      thread(Array.from({ length: 5 }, (_, i) => visit({ id: `v${i}` })), {}, 50),
    )
    expect((await getPropertyRecord('prop-1', OFFICE))?.hasEarlierActivity).toBe(false)
  })

  // TURF-066: the link existed and the page never asked for more rows.
  it('asks the query for the default page unless the full history is requested', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()], {}, 25))

    const recent = await getPropertyRecord('prop-1', OFFICE)
    expect(getPropertyActivityThread).toHaveBeenLastCalledWith('prop-1', OFFICE, { limit: 25 })
    expect(recent?.activityHistory).toBe('recent')

    const all = await getPropertyRecord('prop-1', OFFICE, {}, { history: 'all' })
    expect(getPropertyActivityThread).toHaveBeenLastCalledWith('prop-1', OFFICE, { limit: 200 })
    expect(all?.activityHistory).toBe('all')
  })
})

describe('drive time (CORRECTION 1)', () => {
  it('has no drive-time field on the property record at all', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    const keys = Object.keys(record!.property)
    expect(keys.filter((k) => /drive/i.test(k))).toEqual([])
    // Drive time is route-sequence dependent, so it lives on a route stop. Reorder the
    // route and it changes; the property does not.
    expect(JSON.stringify(record!.property)).not.toMatch(/drive/i)
  })
})

describe('materials (CORRECTION 7)', () => {
  it('shows a materials line on a snow visit that used them', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          serviceType: 'snow',
          divisionName: 'Snow',
          accumulationInches: '3.1',
          materialsUsed: '40 lbs traction sand',
          materialsBilledMicros: 6_400_000n,
        }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.materials).toEqual({
      summary: '40 lbs traction sand',
      billedMicros: 6_400_000n,
    })
  })

  it('carries what we BILLED and never what the material cost us', async () => {
    // The property page is screen-shared with customers during a billing dispute. Billed is a
    // number they already have on their invoice; cost is our purchase price, and "$12 cost,
    // $45 billed" on a shared screen ends the relationship rather than the dispute. Asserted as
    // absence of any cost-shaped key, so re-adding one to the view model fails here
    // (green-thumb). Materials margin is a Slice 6 per-account, per-season report.
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          serviceType: 'snow',
          divisionName: 'Snow',
          materialsUsed: '80 lbs treated salt',
          materialsBilledMicros: 45_000_000n,
          materialsCostMicros: 12_000_000n,
        } as never),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    const materials = record!.activity[0]!.materials!
    expect(Object.keys(materials)).toEqual(['summary', 'billedMicros'])
    expect(JSON.stringify(materials, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toMatch(
      /cost/i,
    )
    expect(materials.billedMicros).toBe(45_000_000n)
  })

  it('omits the line entirely on a mowing visit rather than rendering an empty row', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.materials).toBeNull()
  })
})

describe('money visibility', () => {
  it('reads revenue when the query supplied it', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([visit({ revenueMicros: 52_000_000n })]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.revenueMicros).toBe(52_000_000n)
  })

  it('keeps the revenue key ABSENT for a viewer who may not read money', async () => {
    // property-activity.ts omits the KEY, not just the value, for a viewer without
    // financials:read — and the mapper must preserve that rather than flattening to null.
    //
    // The two are different facts and the UI states one of them as an assertion: a null revenue
    // on a completed push renders "Seasonal contract — not separately billed". Collapse them and
    // a redacted row tells the viewer something FALSE about the business rather than simply
    // withholding a number. TURF-018 makes this reachable by giving crew a scoped property view.
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', { role: 'crew' })
    expect('revenueMicros' in record!.activity[0]!).toBe(false)
    expect(record?.activity[0]?.revenueMicros).toBeUndefined()
  })

  it('distinguishes a genuine seasonal-flat null from a redacted absence', async () => {
    // An office viewer on a seasonal-flat push: the key is PRESENT and null, which is the only
    // case that may render the seasonal-contract line.
    getPropertyActivityThread.mockResolvedValue(
      thread([visit({ revenueMicros: null } as never)]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect('revenueMicros' in record!.activity[0]!).toBe(true)
    expect(record?.activity[0]?.revenueMicros).toBeNull()
  })
})

describe('the customer contact panel', () => {
  it('carries the phone and email through, so the office can call from the record', async () => {
    // THIS WAS SILENTLY EMPTY UNTIL 2026-08-22. `property-activity.ts` selected only name and status,
    // so ContactPanel rendered its own empty state on every property in the book — built, wired and
    // useless, the same shape as the property page passing no `fileStore` and showing no photos. A
    // mocked test cannot see a missing column in a SELECT, which is why this asserts the mapped output.
    getPropertyActivityThread.mockResolvedValue(thread([]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.customer.phone).toBe('317-555-0142')
    expect(record?.customer.email).toBe('marge.hollen@example.com')
  })

  it('renders the customer-since YEAR, not the full date', async () => {
    // "Customer since 2019" is what an operator needs — whether they are talking to a new account or a
    // fifteen-year one. The exact day is precision nobody uses on this screen.
    getPropertyActivityThread.mockResolvedValue(thread([]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.customer.customerSinceLabel).toBe('Customer since 2019')
  })

  it('leaves the since-label null rather than inventing a year', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([], { customerSince: null }))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.customer.customerSinceLabel).toBeNull()
  })

  it('does NOT carry payment terms or invoice delivery, which are restricted', async () => {
    // The panel's `preferencesLabel` stays null on purpose: `invoice_delivery_method` and terms are
    // restricted financial fields, and this screen has no reader for them. Selecting them to render a
    // decorative line would put money-adjacent data in a payload for no purpose.
    getPropertyActivityThread.mockResolvedValue(thread([]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.customer.preferencesLabel).toBeNull()
  })
})

describe('standing crew notes', () => {
  it('surfaces high-stakes flags above free text', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([], {
        requiresAccessCode: true,
        gateDetails: 'Gate code 4417. Latch sticks — lift, do not pull.',
        hasAnimalWarning: true,
        isNoSalt: true,
        crewNotes: 'Do not blow clippings toward the pool.',
      }),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    const flags = record!.crewNotes.map((n) => n.flag)
    expect(flags.slice(0, 3)).toEqual(['access_code', 'animal_warning', 'no_salt'])
    expect(record!.crewNotes.at(-1)?.flag).toBeNull()
    expect(record!.crewNotes[0]?.body).toContain('4417')
  })

  it('states what is permitted instead of salt, not just the prohibition', async () => {
    // TURF-028 (a). A bare "traction material only" is a false instruction on a property whose owner
    // keeps pet-safe de-icer in the garage, and it leaves the driver choosing between the flag and a
    // hazard — the false choice ADR-0016 turns on.
    getPropertyActivityThread.mockResolvedValue(
      thread([], { isNoSalt: true, noSaltAlternative: 'sand_or_grit_ok' }),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    const flag = record!.crewNotes.find((n) => n.flag === 'no_salt')
    // The prohibition still LEADS — it is what makes a driver stop and read.
    expect(flag?.body).toMatch(/^NO SALT/)
    expect(flag?.body).toMatch(/sand or grit/i)
  })

  it('says traction material only when nothing else is permitted', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([], { isNoSalt: true, noSaltAlternative: 'none' }),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record!.crewNotes.find((n) => n.flag === 'no_salt')?.body).toMatch(/traction material/i)
  })

  it('shows the no-salt flag on the office record regardless of service type', async () => {
    // THE ASYMMETRY WITH THE CREW SCREEN IS DELIBERATE (TURF-028 (b)). The crew stop scopes no_salt to
    // snow visits; this record does not scope at all, because a PROPERTY has no service type and the
    // office is doing agreement-time planning that needs the whole picture. Anyone tempted to make the
    // two consistent should fail here and read the reasoning first.
    getPropertyActivityThread.mockResolvedValue(
      thread([], { isNoSalt: true, noSaltAlternative: 'sand_or_grit_ok' }),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record!.crewNotes.some((n) => n.flag === 'no_salt')).toBe(true)
  })

  it('shows where not to pile snow on the office record, unscoped (TURF-037)', async () => {
    // Same asymmetry as no-salt: the office plans the winter at agreement time, on a record that has
    // no service type, so the restriction is always in view here even though the crew sees it on
    // snow stops only.
    getPropertyActivityThread.mockResolvedValue(
      thread([], { snowPileRestrictions: 'Garage door on the north side' }),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record!.crewNotes.find((n) => n.flag === 'no_pile')?.body).toBe(
      'Don’t pile snow: Garage door on the north side',
    )
  })

  it('does not mention salt at all on a property without the flag', async () => {
    // The alternative column is defaulted on every property, so a derivation keyed off the wrong
    // field would put a no-salt line on all sixteen of them.
    getPropertyActivityThread.mockResolvedValue(thread([], { isNoSalt: false }))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record!.crewNotes.some((n) => n.flag === 'no_salt')).toBe(false)
  })

  it('omits blank notes instead of rendering empty panels', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([], { crewNotes: '   ' }))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.crewNotes).toEqual([])
  })
})

describe('skip details and the rain-delay chain (CORRECTION 5)', () => {
  it('links a skipped visit to the visit that replaced it', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          id: 'skipped-aug-7',
          scheduledDate: '2026-08-07',
          status: 'skipped',
          skipReason: 'rain',
          skipNote: '1.4 in overnight',
          isBillable: false,
          arrivalAt: null,
          departureAt: null,
          completedAt: null,
          rescheduledToVisitId: 'done-aug-8',
        }),
        visit({ id: 'done-aug-8', scheduledDate: '2026-08-08' }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    const skipped = record!.activity.find((e) => e.id === 'skipped-aug-7')
    expect(skipped?.skip?.reason).toBe('rain')
    expect(skipped?.skip?.isBillable).toBe(false)
    expect(skipped?.skip?.rescheduledTo?.visitId).toBe('done-aug-8')
  })

  it('leaves the chain null when the replacement is outside this page window', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          status: 'skipped',
          skipReason: 'rain',
          rescheduledToVisitId: 'not-loaded',
          arrivalAt: null,
          departureAt: null,
        }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.skip?.rescheduledTo).toBeNull()
  })

  it('treats a skipped visit as non-billable when isBillable is null', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([visit({ status: 'skipped', skipReason: 'rain', isBillable: null })]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.skip?.isBillable).toBe(false)
  })
})

describe('labor overage flag', () => {
  it('flags a visit that ran materially over its estimate', async () => {
    // 45 min estimated, 70 min actual — 55% over.
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          arrivalAt: new Date('2026-08-14T13:00:00Z'),
          departureAt: new Date('2026-08-14T14:10:00Z'),
        }),
      ]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.overageNote).toMatch(/over estimate/)
  })

  it('does not flag a visit within tolerance', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.overageNote).toBeNull()
  })
})

describe('liability record', () => {
  it('marks a snow visit with both timestamps as a liability record', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([visit({ serviceType: 'snow', divisionName: 'Snow' })]),
    )
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.isLiabilityRecord).toBe(true)
  })

  it('does not mark a mowing visit', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.isLiabilityRecord).toBe(false)
  })
})

describe('photo URLs', () => {
  it('presigns photos through the storage adapter', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          photos: [
            {
              id: 'photo-1',
              storageKey: 'visits/visit-1/front.jpg',
              contentType: 'image/jpeg',
              caption: 'Front bed edged',
              takenAt: new Date('2026-08-14T13:50:00Z'),
              uploadedAt: new Date('2026-08-14T18:00:00Z'),
              source: 'crew',
            },
          ],
        }),
      ]),
    )
    const fileStore = {
      getSignedUrl: vi.fn().mockResolvedValue({ ok: true, data: { url: 'https://signed/x' } }),
    }
    const record = await getPropertyRecord('prop-1', OFFICE, {
      fileStore: fileStore as never,
    })
    expect(record?.activity[0]?.photos[0]?.url).toBe('https://signed/x')
    expect(record?.activity[0]?.photos[0]?.alt).toBe('Front bed edged')
    // Never a raw bucket URL — a guessed key must not read a customer's property photo.
    expect(fileStore.getSignedUrl).toHaveBeenCalledWith('visits/visit-1/front.jpg', 900)
  })

  it('renders the record without URLs when storage is unconfigured', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          photos: [
            {
              id: 'photo-1',
              storageKey: 'k',
              contentType: 'image/jpeg',
              caption: null,
              takenAt: null,
              uploadedAt: new Date(),
              source: 'crew',
            },
          ],
        }),
      ]),
    )
    // A property record is still useful without its pictures; it is not useful as a 500.
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.photos[0]?.url).toBeNull()
  })

  it('drops a single unsignable photo URL without failing the page', async () => {
    getPropertyActivityThread.mockResolvedValue(
      thread([
        visit({
          photos: [
            {
              id: 'photo-1',
              storageKey: 'k',
              contentType: 'image/jpeg',
              caption: null,
              takenAt: null,
              uploadedAt: new Date(),
              source: 'crew',
            },
          ],
        }),
      ]),
    )
    const fileStore = {
      getSignedUrl: vi.fn().mockResolvedValue({ ok: false, error: { code: 'X', message: 'no' } }),
    }
    const record = await getPropertyRecord('prop-1', OFFICE, { fileStore: fileStore as never })
    expect(record?.activity[0]?.photos[0]?.url).toBeNull()
  })
})

describe('deferred Slice 1 seams', () => {
  it('reports no agreements, because recurrence is not modelled yet', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    // The screen shows its empty state rather than inventing a cadence.
    expect(record?.agreements).toEqual([])
  })

  it('reports no invoice, because invoicing is a nullable seam in Slice 1', async () => {
    getPropertyActivityThread.mockResolvedValue(thread([visit()]))
    const record = await getPropertyRecord('prop-1', OFFICE)
    expect(record?.activity[0]?.invoice).toBeNull()
  })
})

describe('the crew size and crew list disagreeing (TURF-069)', () => {
  const noteFor = async (overrides: Partial<PropertyActivityVisit>) => {
    getPropertyActivityThread.mockResolvedValue(thread([visit(overrides)]))
    return (await getPropertyRecord('prop-1', OFFICE))?.activity[0]?.rosterNote
  }

  it('is noted in either direction', async () => {
    expect(await noteFor({ crewSize: 3, rosterSize: 2 })).toBe(
      '3 people recorded. The crew list shows 2 on Crew A that day.',
    )
    expect(await noteFor({ crewSize: 1, rosterSize: 2 })).toBe(
      '1 person recorded. The crew list shows 2 on Crew A that day.',
    )
  })

  it.each([
    ['they agree', { crewSize: 2, rosterSize: 2 }],
    ['nobody is on the crew list', { crewSize: 3, rosterSize: 0 }],
    ['no headcount was recorded', { crewSize: null, rosterSize: 2 }],
    ['the stop is not finished', { status: 'scheduled' as const, crewSize: 3, rosterSize: 2 }],
    ['the viewer may not see the roster', {}],
  ])('says nothing when %s', async (_label, overrides) => {
    expect(await noteFor(overrides)).toBeNull()
  })
})
