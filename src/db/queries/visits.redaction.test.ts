// THE WIRING TEST for the crew read boundary (redline findings 14 and 15).
//
// A separate file from visits.test.ts on purpose: that file asserts the mapper's DERIVATIONS and
// stubs getRouteForDate to return well-formed rows. This one asserts the third layer of the
// money defence — that `getTodayForCrew` runs `assertNoRestrictedFields` on the payload it is
// about to hand to the render — and it does that by feeding the mapper a row shape it is NOT
// supposed to receive.
//
// Delete the `assertNoRestrictedFields(viewer.role, day)` line in visits.ts and the first test
// here fails. Wire the tripwire with the OLD substring pattern and the second one fails, because
// `totalStops` is a required crew field ("Stop 3 of 11") that the old pattern matched.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { RouteStop } from './todays-route'

const getRouteForDate = vi.hoisted(() => vi.fn())
const getPreviousStopNames = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null))

vi.mock('./todays-route', () => ({
  getRouteForDate,
  getPreviousStopNames,
  getDivisionsWithWorkOnDate: vi.fn(),
}))

const { getTodayForCrew } = await import('./visits')

const CREW = {
  role: 'crew' as const,
  scope: { kind: 'assigned_today' as const, assignedCrew: 'Crew A', localDate: '2026-08-20' },
}

const OFFICE = { role: 'office' as const, scope: { kind: 'all' as const } }

function stop(overrides: Partial<Record<string, unknown>> = {}): RouteStop {
  return {
    visitId: 'visit-1',
    sequence: 1,
    status: 'scheduled',
    serviceType: 'mowing',
    scheduledDate: '2026-08-20',
    assignedCrew: 'Crew A',
    arrivalAt: null,
    departureAt: null,
    completedAt: null,
    equipmentUsed: null,
    crewNote: null,

    divisionId: 'div-1',
    divisionName: 'Lawncare',

    propertyId: 'prop-1',
    propertyLabel: null,
    addressLine1: '1418 Kestrel Ridge Ln',
    addressLine2: null,
    city: 'Larkhaven',
    state: 'IN',
    postalCode: '46074',
    latitude: '47.552000',
    longitude: '-89.914000',
    estimatedServiceMinutes: 45,
    routeSortOrder: 3,

    requiresAccessCode: false,
    hasAnimalWarning: false,
    isNoSalt: false,
    snowPileRestrictions: null,
    crewNotes: null,
    gateDetails: null,
    parkingNotes: null,

    customerId: 'cust-1',
    customerName: 'Acme HOA',
    customerStatus: 'active',
    ...overrides,
  } as RouteStop
}

beforeEach(() => {
  getRouteForDate.mockReset()
  getRouteForDate.mockResolvedValue([])
})

describe('the crew read boundary is armed', () => {
  it('throws when the assembled crew payload carries a money field', async () => {
    // Reach the assertion by making a value the mapper places verbatim on the FieldDay carry a
    // restricted key. `crewLabel` is passed straight through from the caller, so a money-shaped
    // object there is assembled into the payload without the mapper inspecting it — exactly the
    // class of leak column-omission and the type cannot catch.
    await expect(
      getTodayForCrew({
        ...CREW,
        crewLabel: { label: 'Crew A', revenueMicros: 52_000_000n } as unknown as string,
      }),
    ).rejects.toThrow(/revenueMicros/)
  })

  it('stays silent for an office viewer, who may read money', async () => {
    await expect(
      getTodayForCrew({
        ...OFFICE,
        crewLabel: { label: 'Owner', revenueMicros: 52_000_000n } as unknown as string,
      }),
    ).resolves.toBeDefined()
  })

  it('does not throw on totalStops, the false positive that made the old pattern unwireable', async () => {
    // FINDING 15. The pattern used to be a substring match including /total/, so `totalStops` —
    // the crew's "Stop 3 of 11" counter — matched. Wiring the tripwire with that pattern threw
    // on EVERY field render; wiring the stripper silently deleted the stop count. This asserts
    // the fix at the boundary, not just in the unit test: a real multi-stop day renders.
    getRouteForDate.mockResolvedValue([
      stop({ visitId: 'a' }),
      stop({ visitId: 'b' }),
      stop({ visitId: 'c' }),
    ])

    const day = await getTodayForCrew(CREW)
    expect(day.totalStops).toBe(3)
    expect(day.remainingStops).toBe(3)
  })

  it('does not throw on a fully populated day, so the tripwire cannot blank a crew mid-route', async () => {
    // The reliability half of the decision (ADR-0003 § 2 vs § 3): a tripwire that throws must
    // not turn a well-formed route into an error boundary. Every optional branch of the mapper
    // is exercised — flags, notes, pace, completed and in-progress stops.
    getRouteForDate.mockResolvedValue([
      stop({
        visitId: 'a',
        status: 'complete',
        arrivalAt: new Date('2026-08-20T12:00:00Z'),
        departureAt: new Date('2026-08-20T12:40:00Z'),
        completedAt: new Date('2026-08-20T12:40:00Z'),
        equipmentUsed: '52" stander',
      }),
      stop({
        visitId: 'b',
        status: 'in_progress',
        arrivalAt: new Date('2026-08-20T13:00:00Z'),
        requiresAccessCode: true,
        hasAnimalWarning: true,
        isNoSalt: true,
        gateDetails: '#4417',
        crewNotes: 'Park on the street.',
        parkingNotes: 'Do not block the drive.',
        crewNote: 'Gate was locked last week.',
        serviceType: 'snow',
        divisionName: 'Snow',
      }),
      stop({ visitId: 'c', status: 'skipped' }),
      stop({ visitId: 'd', status: 'scheduled' }),
    ])

    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.visitId).toBe('b')
    expect(day.currentVisit?.crewNotes.length).toBeGreaterThan(0)
    expect(day.route).toHaveLength(4)
  })

  it('does not throw on a suspended account, and the hold it adds carries no money word', async () => {
    // Slice 2 added the first CUSTOMER-derived field on the crew screen, which is the boundary this
    // file guards — so the hold has to clear the tripwire rather than blank the route for a crew
    // standing at a suspended address, and it must not have smuggled a balance in to do its job.
    getRouteForDate.mockResolvedValue([
      stop({ visitId: 'a', customerStatus: 'suspended', revenueMicros: 84_000_000n }),
    ])

    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.hold?.reason).toBe('suspended')
    // The whole assembled hold, not just its keys: the tripwire matches field NAMES, so a figure
    // interpolated into a copy STRING would sail past it. This is the check that catches that.
    expect(JSON.stringify(day.currentVisit?.hold)).not.toMatch(
      /revenue|price|balance|invoice|owe|\$|\d/i,
    )
  })
})
