// Tests for the field-day mapper — the seam between the route row query and the crew screen's
// view model. redline finding 9: this file did not exist, and THREE of the bugs shipped in this
// module came from that gap (a UTC date, drive time on a completed stop, an unguarded longitude).
//
// The row query itself is not exercised here; it needs a database. These tests drive the pure
// derivations through getTodayForCrew's public surface by stubbing getRouteForDate.
//
// Two invariants are load-bearing and asserted directly rather than left to review:
//   1. NO MONEY reaches the field day, whatever the row query hands over.
//   2. The date comes from the viewer's resolved scope, never from a caller parameter.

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

function stop(overrides: Partial<RouteStop> = {}): RouteStop {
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
    crewSize: null,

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
    noSaltAlternative: 'none',
    snowPileRestrictions: null,
    crewNotes: null,
    // A fixed instant, not `new Date()`: the notes-changed label is asserted below and a moving
    // fixture would make that assertion depend on the day the suite runs.
    propertyUpdatedAt: new Date('2026-08-14T15:00:00Z'),
    gateDetails: null,
    parkingNotes: null,

    customerId: 'cust-1',
    customerName: 'Marge Hollen',
    customerStatus: 'active',
    ...overrides,
  }
}

/** Re-sequences so `sequence` always matches position, as the row query guarantees. */
function route(stops: Partial<RouteStop>[]): RouteStop[] {
  return stops.map((s, i) => stop({ ...s, sequence: i + 1 }))
}

beforeEach(() => {
  getRouteForDate.mockReset()
  getRouteForDate.mockResolvedValue([])
})

describe('the date the day is built from', () => {
  it("uses the crew scope's resolved local date, not the server clock", async () => {
    await getTodayForCrew(CREW)
    expect(getRouteForDate).toHaveBeenCalledWith('2026-08-20', CREW)
  })

  it('uses the business local date for an office viewer, never a UTC date', async () => {
    // The shipped bug: new Date().toISOString().slice(0,10) is UTC, so from 7pm Central onward
    // an owner reviewing the evening's work was shown TOMORROW's route with today's completed
    // stops missing. 2026-08-21T01:30Z is Aug 20 in America/Chicago.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-21T01:30:00Z'))
    try {
      await getTodayForCrew(OFFICE)
      expect(getRouteForDate).toHaveBeenCalledWith('2026-08-20', OFFICE)
    } finally {
      vi.useRealTimers()
    }
  })

  it('labels the day from the route date, not from the local clock', async () => {
    await getTodayForCrew(CREW)
    const day = await getTodayForCrew(CREW)
    // 2026-08-20 is a Thursday. Parsed as a calendar day, so it cannot slip a day westward.
    expect(day.dayLabel).toBe('Thursday, Aug 20')
  })
})

describe('no money on the field day', () => {
  it('exposes no price, rate, revenue or cost even when the row carries one', async () => {
    // A row query bug or a future column addition must not leak through this mapper. The view
    // model has no field able to hold money; this asserts the mapper does not add one.
    getRouteForDate.mockResolvedValue(
      route([{ revenueMicros: 52_000_000n }, { visitId: 'visit-2', revenueMicros: 61_000_000n }]),
    )
    const day = await getTodayForCrew(CREW)
    const serialized = JSON.stringify(day, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    expect(serialized).not.toMatch(/revenue|price|rate|invoice|cost|micros/i)
    expect(serialized).not.toContain('52000000')
  })

  it('shows the estimate and never an average-actual (CORRECTION 2)', async () => {
    getRouteForDate.mockResolvedValue(route([{ estimatedServiceMinutes: 45 }]))
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.estimatedMinutes).toBe(45)
    expect(Object.keys(day.currentVisit!)).not.toContain('averageActualMinutes')
  })
})

describe('the current stop', () => {
  it('is the in-progress stop when one exists, even if it is not first', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', status: 'complete', completedAt: new Date('2026-08-20T12:00:00Z') },
        { visitId: 'b', status: 'in_progress', arrivalAt: new Date('2026-08-20T13:00:00Z') },
        { visitId: 'c', status: 'scheduled' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.visitId).toBe('b')
  })

  it('falls back to the first scheduled stop when nothing is in progress', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', status: 'complete', completedAt: new Date('2026-08-20T12:00:00Z') },
        { visitId: 'b', status: 'scheduled' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.visitId).toBe('b')
  })

  it('skips over a skipped stop rather than sending the crew back to it', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', status: 'skipped' },
        { visitId: 'b', status: 'scheduled' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.visitId).toBe('b')
  })

  it('is null on a fully closed-out day, so the screen renders its empty state', async () => {
    getRouteForDate.mockResolvedValue(
      route([{ status: 'complete', completedAt: new Date('2026-08-20T12:00:00Z') }]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit).toBeNull()
    expect(day.remainingStops).toBe(0)
  })

  it('is null on an empty day without throwing', async () => {
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit).toBeNull()
    expect(day.totalStops).toBe(0)
    expect(day.route).toEqual([])
  })

  it('reports elapsed minutes from arrival, and never a negative number', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-20T13:30:00Z'))
    try {
      getRouteForDate.mockResolvedValue(
        route([{ status: 'in_progress', arrivalAt: new Date('2026-08-20T13:00:00Z') }]),
      )
      expect((await getTodayForCrew(CREW)).currentVisit?.elapsedMinutes).toBe(30)

      // A tablet clock ahead of the server would otherwise show "-4 min on site".
      getRouteForDate.mockResolvedValue(
        route([{ status: 'in_progress', arrivalAt: new Date('2026-08-20T13:34:00Z') }]),
      )
      expect((await getTodayForCrew(CREW)).currentVisit?.elapsedMinutes).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('every stop is openable from the route (TURF-085)', () => {
  it('carries each stop’s own notes and hold, so the next gate code is readable early', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', status: 'in_progress', arrivalAt: new Date('2026-08-20T14:00:00Z') },
        { visitId: 'b', requiresAccessCode: true, gateDetails: 'Code 4417#' },
        { visitId: 'c', customerStatus: 'suspended' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.visits.map((visit) => visit.visitId)).toEqual(['a', 'b', 'c'])
    expect(day.currentVisit).toBe(day.visits[0])
    expect(JSON.stringify(day.visits[1]!.crewNotes)).toContain('4417#')
    expect(day.visits[0]!.hold).toBeNull()
    expect(day.visits[2]!.hold?.reason).toBe('suspended')
  })

  it('says how a closed stop ended, and nothing on an open one', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', status: 'complete', completedAt: new Date('2026-08-20T14:22:00Z') },
        { visitId: 'b', status: 'skipped' },
        { visitId: 'c' },
      ]),
    )
    const labels = (await getTodayForCrew(CREW)).visits.map((visit) => visit.closedLabel)
    expect(labels[0]).toMatch(/^Finished \d{1,2}:22[ap]m$/)
    expect(labels.slice(1)).toEqual(['Skipped', null])
  })
})

describe('the context label under a route stop (CORRECTION 1)', () => {
  it('shows drive time from the previous stop on an upcoming stop', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', latitude: '47.552000', longitude: '-89.914000' },
        // ~4.8 miles north at 25 mph -> ~12 min.
        { visitId: 'b', latitude: '47.622000', longitude: '-89.914000' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route[1]?.contextLabel).toMatch(/^\d+ min drive$/)
  })

  it('says "Next door" for two houses on the same street', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a', latitude: '47.552000', longitude: '-89.914000' },
        { visitId: 'b', latitude: '47.552200', longitude: '-89.914100' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route[1]?.contextLabel).toBe('Next door')
  })

  it('never shows drive time on the first stop, which has no predecessor', async () => {
    getRouteForDate.mockResolvedValue(route([{}]))
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.contextLabel).toBeNull()
  })

  it('shows the finish time on a completed stop, not drive time to somewhere already visited', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a' },
        { visitId: 'b', status: 'complete', completedAt: new Date('2026-08-20T14:58:00Z') },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route[1]?.contextLabel).toBe('9:58am')
    expect(day.route[1]?.contextLabel).not.toMatch(/drive/)
  })

  it('shows the start time on an in-progress stop', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a' },
        { visitId: 'b', status: 'in_progress', arrivalAt: new Date('2026-08-20T14:12:00Z') },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route[1]?.contextLabel).toBe('Started 9:12am')
  })

  it('omits drive time when either property has not been geocoded yet', async () => {
    // redline finding 7: the guard checked latitude and then asserted longitude non-null. A row
    // with a latitude but no longitude is possible and must not throw on a crew screen.
    for (const partial of [
      { latitude: null, longitude: null },
      { latitude: '47.622000', longitude: null },
      { latitude: null, longitude: '-89.914000' },
    ]) {
      getRouteForDate.mockResolvedValue(
        route([{ visitId: 'a' }, { visitId: 'b', ...partial }]),
      )
      const day = await getTodayForCrew(CREW)
      expect(day.route[1]?.contextLabel, JSON.stringify(partial)).toBeNull()
    }
  })

  it('omits drive time when a stored coordinate is unparseable', async () => {
    getRouteForDate.mockResolvedValue(
      route([{ visitId: 'a' }, { visitId: 'b', latitude: 'NaN', longitude: '-89.914000' }]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route[1]?.contextLabel).toBeNull()
  })

  it('labels a skipped stop so the crew sees why without opening it', async () => {
    getRouteForDate.mockResolvedValue(route([{ status: 'skipped' }]))
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.skipLabel).toBe('Skipped')
  })

  it('leaves skipLabel null on work that was not skipped', async () => {
    getRouteForDate.mockResolvedValue(route([{}]))
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.skipLabel).toBeNull()
  })

  it('carries high-stakes flags onto the row, so the night can be planned from the list', async () => {
    // TURF-028 (c). The driver plans at 03:40 and a flag shown only after they tap in has already
    // lost the chance to change the drive order — or to check the truck has sand on it.
    getRouteForDate.mockResolvedValue(
      route([{ requiresAccessCode: true, hasAnimalWarning: true }]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.flags).toEqual(['access_code', 'animal_warning'])
  })

  it('leaves flags empty on a stop that carries none', async () => {
    getRouteForDate.mockResolvedValue(route([{}]))
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.flags).toEqual([])
  })

  it('scopes the row flags by service type, exactly as the stop detail does', async () => {
    // THE POINT OF DERIVING THESE FROM `deriveCrewNotes` rather than the columns. A flag suppressed on
    // the detail reappearing on the list is the worse direction of a drift bug, because the list is
    // what the route gets planned from — and two copies of the scoping matrix is how that happens.
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'mowing', isNoSalt: true }]))
    expect((await getTodayForCrew(CREW)).route[0]?.flags).toEqual([])

    getRouteForDate.mockResolvedValue(route([{ serviceType: 'snow', isNoSalt: true }]))
    expect((await getTodayForCrew(CREW)).route[0]?.flags).toEqual(['no_salt'])
  })

  it('carries the pile restriction onto the ROW on a snow night, and nowhere else (TURF-037)', async () => {
    // The route list is where this flag earns its keep: the driver decides where the pile goes on
    // approach, before arriving, and a restriction read after the first push is read too late.
    getRouteForDate.mockResolvedValue(
      route([{ serviceType: 'snow', snowPileRestrictions: 'Septic field, east lawn' }]),
    )
    expect((await getTodayForCrew(CREW)).route[0]?.flags).toEqual(['no_pile'])

    getRouteForDate.mockResolvedValue(
      route([{ serviceType: 'mowing', snowPileRestrictions: 'Septic field, east lawn' }]),
    )
    expect((await getTodayForCrew(CREW)).route[0]?.flags).toEqual([])
  })

  it('states where not to pile in the imperative, with the property’s own words (TURF-037)', async () => {
    getRouteForDate.mockResolvedValue(
      route([{ serviceType: 'snow', snowPileRestrictions: '  Not over the hydrant at the curb  ' }]),
    )
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    const flag = notes.find((n) => n.flag === 'no_pile')
    // The verb leads: "hydrant at the curb" on its own could be read as where the pile GOES.
    expect(flag?.body).toBe('Don’t pile snow: Not over the hydrant at the curb')
  })

  it('raises no pile flag from whitespace alone', async () => {
    // The column refuses blank text, but a row written before the constraint or by a raw script must
    // not put an empty amber line on a snow stop.
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'snow', snowPileRestrictions: '   ' }]))
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes.some((n) => n.flag === 'no_pile')).toBe(false)
  })

  it('dates the standing notes separately from the route', async () => {
    // TURF-028 (e) / § 6.4. The route is volatile and the notes change on the order of months, so one
    // blended freshness figure makes a gate code correct since March read as alarmingly old — and a
    // crew who learns the label overstates staleness ignores it the once it matters. This is the
    // PROPERTY's updated_at, not the fetch time: the driver's question is when the record changed.
    getRouteForDate.mockResolvedValue(route([{ crewNotes: 'Gate code 4417.' }]))
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.crewNotesUpdatedLabel).toBe('Aug 14, 2026')
  })

  it('gives no notes date when there are no notes, because a date on an empty panel is noise', async () => {
    // A property that has never needed a note is the NORMAL case, not a stale one.
    getRouteForDate.mockResolvedValue(route([{}]))
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.crewNotesUpdatedLabel).toBeNull()
  })

  it('dates a flag-only property, which has notes without any free text', async () => {
    // The flags derive notes with no `crew_notes` column set, so keying the label off the raw column
    // would leave the loudest panel on the screen undated.
    getRouteForDate.mockResolvedValue(route([{ crewNotes: null, hasAnimalWarning: true }]))
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.crewNotesUpdatedLabel).toBe('Aug 14, 2026')
  })

  it('does not degrade Start over stale notes — the label is the whole intervention', async () => {
    // § 6.4 is explicit: STALE notes leave Start fully available. Blocking a snow driver in a dead
    // zone over 50-minute-old notes would take the exact failure TURF-027 was built to fix and
    // reintroduce it as policy. A 50-minute-old gate code still beats no gate code.
    getRouteForDate.mockResolvedValue(
      route([{ status: 'scheduled', crewNotes: 'Gate code 4417.' }]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.currentVisit?.crewNotesUpdatedLabel).toBe('Aug 14, 2026')
    // Nothing on the view model withholds the action. `hold` is the ONLY thing that ever does, and
    // it is null here — an assertion that would fail if a notes-based gate were ever added.
    expect(day.currentVisit?.hold).toBeNull()
  })

  it('never puts a free-text note on the row', async () => {
    // The row has one line of subtext and no room for prose. Only the flags cross over; the notes
    // themselves stay on the stop detail where there is space to read them.
    getRouteForDate.mockResolvedValue(
      route([{ crewNotes: 'Do not blow clippings toward the pool.' }]),
    )
    expect((await getTodayForCrew(CREW)).route[0]?.flags).toEqual([])
  })
})

describe('the service hold on a suspended account (Slice 2, domain-rules § 5)', () => {
  it('surfaces a hold on the route row AND the current stop, so it is seen before the crew unloads', async () => {
    // The block has to be visible at a glance in BOTH places. A hold only on the current stop
    // arrives too late — the crew has already driven to stop 7 with the trailer.
    getRouteForDate.mockResolvedValue(route([{ customerStatus: 'suspended' }]))
    const day = await getTodayForCrew(CREW)

    expect(day.route[0]?.hold?.reason).toBe('suspended')
    expect(day.currentVisit?.hold?.reason).toBe('suspended')
    expect(day.currentVisit?.hold?.headline).toMatch(/do not work/i)
  })

  it('carries no balance, amount or account figure — only an instruction', async () => {
    // THE CONSTRAINT MOST LIKELY TO BE VIOLATED BY A WELL-MEANING VERSION OF THIS FEATURE.
    // "This customer owes $840" is exactly what must not reach a tablet. The crew needs to know
    // not to work; the arrears are the office's (CLAUDE.md § Job costing). Both strings are
    // literals in the mapper, so there is no interpolation seam for a figure to arrive through.
    getRouteForDate.mockResolvedValue(
      route([{ customerStatus: 'suspended', revenueMicros: 84_000_000n }]),
    )
    const day = await getTodayForCrew(CREW)

    const hold = JSON.stringify(day.currentVisit?.hold)
    expect(hold).not.toMatch(/\$|\d/)
    expect(Object.keys(day.currentVisit!.hold!).sort()).toEqual([
      'headline',
      'instruction',
      'reason',
    ])
  })

  it('leaves an active account unheld', async () => {
    getRouteForDate.mockResolvedValue(route([{ customerStatus: 'active' }]))
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.hold).toBeNull()
    expect(day.currentVisit?.hold).toBeNull()
  })

  it('does NOT hold an inactive account — a closed account is not a non-paying one', async () => {
    // `inactive` is a CLOSED account: a scheduling mistake for the office, not a payment dispute
    // for a crew to adjudicate in a driveway. Conflating the two teaches crews to read the block
    // as "the office messed up", which is the reading that gets a real suspension worked through.
    getRouteForDate.mockResolvedValue(route([{ customerStatus: 'inactive' }]))
    const day = await getTodayForCrew(CREW)
    expect(day.route[0]?.hold).toBeNull()
    expect(day.currentVisit?.hold).toBeNull()
  })

  it('changes the instruction, not the presence of the hold, once the work is underway', async () => {
    // A crew already mid-lawn must be told to FINISH AND CLOSE OUT, not to turn around. Refusing
    // the write would destroy the liability timestamps and the job-costing row — see the long
    // comment on deriveHold. The hold stays visible as context; it never becomes a trap.
    getRouteForDate.mockResolvedValue(
      route([
        {
          customerStatus: 'suspended',
          status: 'in_progress',
          arrivalAt: new Date('2026-08-20T13:00:00Z'),
        },
      ]),
    )
    const day = await getTodayForCrew(CREW)

    expect(day.currentVisit?.hold).not.toBeNull()
    expect(day.currentVisit?.hold?.instruction).toMatch(/close this stop out/i)
    expect(day.currentVisit?.hold?.headline).toMatch(/do not return/i)
  })

  it('still holds a mixed route per stop, never for the whole day', async () => {
    // One suspended account among nine good ones must mark exactly one row. A day-level flag
    // would stop-work an entire route over a single unpaid customer.
    getRouteForDate.mockResolvedValue(
      route([
        { visitId: 'a' },
        { visitId: 'b', customerStatus: 'suspended' },
        { visitId: 'c' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.route.map((s) => s.hold === null)).toEqual([true, false, true])
  })
})

describe('standing crew notes', () => {
  it('surfaces the three high-stakes flags before free text', async () => {
    // `serviceType: 'snow'` is REQUIRED for all three to appear at once — no_salt is scoped to snow
    // (TURF-028 (b)), and this fixture defaults to mowing. Without it this test asserts a matrix the
    // app deliberately no longer produces.
    getRouteForDate.mockResolvedValue(
      route([
        {
          serviceType: 'snow',
          requiresAccessCode: true,
          gateDetails: 'Gate code 4417. Latch sticks — lift, do not pull.',
          hasAnimalWarning: true,
          isNoSalt: true,
          crewNotes: 'Do not blow clippings toward the pool.',
          parkingNotes: 'Park on the street, not the apron.',
        },
      ]),
    )
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes.slice(0, 3).map((n) => n.flag)).toEqual([
      'access_code',
      'animal_warning',
      'no_salt',
    ])
    expect(notes[0]?.body).toContain('4417')
    expect(notes.filter((n) => n.flag === null)).toHaveLength(2)
  })

  it('states the access-code requirement even when no gate details were recorded', async () => {
    // "Access code required" with no code is still actionable — the crew calls the office.
    // Silence reads as "walk straight in", which is how a truck ends up idling at a locked gate.
    getRouteForDate.mockResolvedValue(route([{ requiresAccessCode: true, gateDetails: null }]))
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes[0]?.flag).toBe('access_code')
    expect(notes[0]?.body).not.toBe('')
  })

  it('states the no-salt rule in the imperative, because salting is the liability event', async () => {
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'snow', isNoSalt: true }]))
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes[0]?.body).toMatch(/NO SALT/)
  })

  it('tells the crew what they MAY use, so the flag is not a choice between it and a hazard', async () => {
    // TURF-028 (a). This is the crew half, and it must not drift from the office record —
    // both call `noSaltNoteBody`, because an office screen promising sand while the crew screen
    // forbids everything is the exact failure the shared StandingNotesPanel exists to prevent.
    getRouteForDate.mockResolvedValue(
      route([{ serviceType: 'snow', isNoSalt: true, noSaltAlternative: 'customer_supplies_own' }]),
    )
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes[0]?.body).toMatch(/^NO SALT/)
    // Says WHERE to look. Left in the garage and unfindable at 4am is the same as not existing.
    expect(notes[0]?.body).toMatch(/garage/i)
  })

  it('hides no-salt on a mow, because a salt flag in July is what makes the panel stop being read', async () => {
    // TURF-028 (b). The threat these flags face is banner blindness, not a missing gate: an amber slab
    // that cries wolf on every July mow is an amber slab nobody reads in October.
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'mowing', isNoSalt: true }]))
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes.some((n) => n.flag === 'no_salt')).toBe(false)
  })

  it('keeps the gate code and the dog on every service type', async () => {
    // Neither is seasonal. A gate is locked whatever you came to do, and the dog is there in January.
    for (const serviceType of ['mowing', 'snow', 'landscape', 'treatment'] as const) {
      getRouteForDate.mockResolvedValue(
        route([{ serviceType, requiresAccessCode: true, hasAnimalWarning: true }]),
      )
      const flags = (await getTodayForCrew(CREW)).currentVisit!.crewNotes.map((n) => n.flag)
      expect(flags).toContain('access_code')
      expect(flags).toContain('animal_warning')
    }
  })

  it('never filters a free-text note by service type', async () => {
    // The operator wrote these for this property and we do not know which visit they meant. Scoping
    // them would be the software deciding it knows better than the paper it replaced.
    getRouteForDate.mockResolvedValue(
      route([{ serviceType: 'snow', crewNotes: 'Do not blow clippings toward the pool.' }]),
    )
    const notes = (await getTodayForCrew(CREW)).currentVisit!.crewNotes
    expect(notes.filter((n) => n.flag === null)).toHaveLength(1)
  })

  it('drops whitespace-only notes rather than rendering an empty panel', async () => {
    getRouteForDate.mockResolvedValue(route([{ crewNotes: '   ', parkingNotes: '' }]))
    expect((await getTodayForCrew(CREW)).currentVisit!.crewNotes).toEqual([])
  })

  it('gives every note a distinct id, so a keyed list does not collapse rows', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        {
          requiresAccessCode: true,
          hasAnimalWarning: true,
          isNoSalt: true,
          crewNotes: 'a',
          parkingNotes: 'b',
        },
      ]),
    )
    const ids = (await getTodayForCrew(CREW)).currentVisit!.crewNotes.map((n) => n.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('the scope checklist', () => {
  it('gives a mowing visit its three tasks with the estimate as a qualifier', async () => {
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'mowing' }]))
    const scope = (await getTodayForCrew(CREW)).currentVisit!.scope
    expect(scope.map((s) => s.id)).toEqual(['mow', 'trim', 'blow'])
    expect(scope[0]?.qualifier).toBe('45 min')
    expect(scope.every((s) => s.isDone === false)).toBe(true)
  })

  it('phrases snow material as a decision, because the property may be no-salt', async () => {
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'snow', divisionName: 'Snow' }]))
    const scope = (await getTodayForCrew(CREW)).currentVisit!.scope
    expect(scope.map((s) => s.id)).toEqual(['drive', 'walk', 'material'])
    expect(scope[2]?.label).toMatch(/if permitted/i)
  })

  it('gives both cleanup types the same haul-away checklist', async () => {
    for (const serviceType of ['cleanup_spring', 'cleanup_fall'] as const) {
      getRouteForDate.mockResolvedValue(route([{ serviceType }]))
      const scope = (await getTodayForCrew(CREW)).currentVisit!.scope
      expect(scope.map((s) => s.id), serviceType).toEqual(['beds', 'leaves', 'haul'])
    }
  })

  it('falls back to a single labelled item for a service without a preset', async () => {
    getRouteForDate.mockResolvedValue(route([{ serviceType: 'landscape' }]))
    const scope = (await getTodayForCrew(CREW)).currentVisit!.scope
    expect(scope).toHaveLength(1)
    expect(scope[0]?.label).toBe('Landscape')
  })

  it('omits the qualifier rather than rendering "null min" without an estimate', async () => {
    getRouteForDate.mockResolvedValue(route([{ estimatedServiceMinutes: null }]))
    const scope = (await getTodayForCrew(CREW)).currentVisit!.scope
    expect(scope[0]?.qualifier).toBeNull()
  })
})

describe('navigation handoff', () => {
  it('builds a geo: URI from cached coordinates', async () => {
    getRouteForDate.mockResolvedValue(route([{}]))
    const href = (await getTodayForCrew(CREW)).currentVisit!.navigationHref
    expect(href).toBe(
      'geo:47.552000,-89.914000?q=47.552000,-89.914000(1418%20Kestrel%20Ridge%20Ln)',
    )
  })

  it('falls back to the address so an ungeocoded property is still navigable', async () => {
    getRouteForDate.mockResolvedValue(route([{ latitude: null, longitude: null }]))
    const href = (await getTodayForCrew(CREW)).currentVisit!.navigationHref
    expect(href).toContain('geo:0,0?q=')
    expect(href).toContain('1418%20Kestrel%20Ridge%20Ln')
    expect(href).toContain('Larkhaven')
    expect(href).not.toContain('null')
  })

  it('escapes an address so a "#" in it cannot truncate the query', async () => {
    getRouteForDate.mockResolvedValue(
      route([{ latitude: null, longitude: null, addressLine1: '12 Main St #4 & Rear' }]),
    )
    const href = (await getTodayForCrew(CREW)).currentVisit!.navigationHref
    expect(href).not.toContain('#')
    expect(href).not.toContain(' & ')
  })
})

describe('division colour mapping', () => {
  it('maps the seeded division names to their field scheme keys', async () => {
    const cases: [string, string][] = [
      ['Snow', 'snow'],
      ['Snow Removal', 'snow'],
      ['Landscape', 'landscape'],
      ['Landscaping', 'landscape'],
      ['Treatments', 'treatment'],
      ['Fertilization', 'treatment'],
      ['Lawncare', 'lawncare'],
    ]
    for (const [divisionName, expected] of cases) {
      getRouteForDate.mockResolvedValue(route([{ divisionName }]))
      expect((await getTodayForCrew(CREW)).route[0]?.division, divisionName).toBe(expected)
    }
  })

  it('is case- and whitespace-insensitive, since division names are user-editable', async () => {
    getRouteForDate.mockResolvedValue(route([{ divisionName: '  SNOW  ' }]))
    expect((await getTodayForCrew(CREW)).route[0]?.division).toBe('snow')
  })

  it('falls back to lawncare for a division it does not recognise', async () => {
    // A custom division ("Hardscape") must render in some colour rather than crash the screen.
    getRouteForDate.mockResolvedValue(route([{ divisionName: 'Hardscape' }]))
    expect((await getTodayForCrew(CREW)).route[0]?.division).toBe('lawncare')
  })
})

describe('pace against the day (never productivity)', () => {
  const completed = (arrival: string, departure: string, estimate: number) => ({
    status: 'complete' as const,
    arrivalAt: new Date(arrival),
    departureAt: new Date(departure),
    completedAt: new Date(departure),
    estimatedServiceMinutes: estimate,
  })

  it('is null before anything is finished, so an unstarted day makes no claim', async () => {
    getRouteForDate.mockResolvedValue(route([{}, {}]))
    expect((await getTodayForCrew(CREW)).paceLabel).toBeNull()
  })

  it('reports time in hand when the crew ran faster than estimated', async () => {
    // 45 estimated, 30 actual -> +15.
    getRouteForDate.mockResolvedValue(
      route([completed('2026-08-20T13:00:00Z', '2026-08-20T13:30:00Z', 45)]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.paceLabel).toBe('+15 min')
    expect(day.isAheadOfPace).toBe(true)
  })

  it('reports the deficit when the crew ran long', async () => {
    // 45 estimated, 70 actual -> -25.
    getRouteForDate.mockResolvedValue(
      route([completed('2026-08-20T13:00:00Z', '2026-08-20T14:10:00Z', 45)]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.paceLabel).toBe('-25 min')
    expect(day.isAheadOfPace).toBe(false)
  })

  it('says "On pace" inside a five-minute band instead of "+1 min"', async () => {
    getRouteForDate.mockResolvedValue(
      route([completed('2026-08-20T13:00:00Z', '2026-08-20T13:43:00Z', 45)]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.paceLabel).toBe('On pace')
  })

  it('sums across the finished stops rather than reporting only the last', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        completed('2026-08-20T13:00:00Z', '2026-08-20T13:30:00Z', 45),
        completed('2026-08-20T14:00:00Z', '2026-08-20T14:30:00Z', 45),
      ]),
    )
    expect((await getTodayForCrew(CREW)).paceLabel).toBe('+30 min')
  })

  it('ignores a completed stop that has no estimate to compare against', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        completed('2026-08-20T13:00:00Z', '2026-08-20T13:30:00Z', 45),
        { ...completed('2026-08-20T14:00:00Z', '2026-08-20T15:30:00Z', 45), estimatedServiceMinutes: null },
      ]),
    )
    expect((await getTodayForCrew(CREW)).paceLabel).toBe('+15 min')
  })

  it('makes no claim when no completed stop carried an estimate', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { ...completed('2026-08-20T13:00:00Z', '2026-08-20T13:30:00Z', 45), estimatedServiceMinutes: null },
      ]),
    )
    expect((await getTodayForCrew(CREW)).paceLabel).toBeNull()
  })

  it('ignores a completed stop missing a timestamp rather than counting it as instant', async () => {
    // departureAt null on a complete visit is an offline-sync artifact. Treating it as a
    // zero-minute stop would report a wildly optimistic pace.
    getRouteForDate.mockResolvedValue(
      route([
        completed('2026-08-20T13:00:00Z', '2026-08-20T13:30:00Z', 45),
        { status: 'complete', arrivalAt: new Date('2026-08-20T14:00:00Z'), departureAt: null, estimatedServiceMinutes: 45 },
      ]),
    )
    expect((await getTodayForCrew(CREW)).paceLabel).toBe('+15 min')
  })

  it('does not count skipped work against the crew', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        completed('2026-08-20T13:00:00Z', '2026-08-20T13:30:00Z', 45),
        { status: 'skipped', estimatedServiceMinutes: 45 },
      ]),
    )
    expect((await getTodayForCrew(CREW)).paceLabel).toBe('+15 min')
  })
})

describe('the day header counts', () => {
  it('counts scheduled and in-progress stops as remaining, and nothing else', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { status: 'complete', completedAt: new Date('2026-08-20T12:00:00Z') },
        { status: 'skipped' },
        { status: 'in_progress', arrivalAt: new Date('2026-08-20T13:00:00Z') },
        { status: 'scheduled' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.totalStops).toBe(4)
    expect(day.remainingStops).toBe(2)
  })

  it("reports the current stop's position, so the crew reads 'Stop 3 of 4'", async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { status: 'complete', completedAt: new Date('2026-08-20T12:00:00Z') },
        { status: 'complete', completedAt: new Date('2026-08-20T12:40:00Z') },
        { status: 'in_progress', arrivalAt: new Date('2026-08-20T13:00:00Z') },
        { status: 'scheduled' },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.sequence).toBe(3)
    expect(day.totalStops).toBe(4)
  })

  it('shows the total as the position on a finished day, not one past the end', async () => {
    getRouteForDate.mockResolvedValue(
      route([
        { status: 'complete', completedAt: new Date('2026-08-20T12:00:00Z') },
        { status: 'complete', completedAt: new Date('2026-08-20T12:40:00Z') },
      ]),
    )
    const day = await getTodayForCrew(CREW)
    expect(day.sequence).toBe(2)
    expect(day.totalStops).toBe(2)
  })

  it("prefers the viewer's crew label over whichever crew owns the current stop", async () => {
    getRouteForDate.mockResolvedValue(route([{ assignedCrew: 'Crew B' }]))
    const day = await getTodayForCrew({ ...CREW, crewLabel: 'Crew A' })
    expect(day.crewLabel).toBe('Crew A')
  })

  it("falls back to the stop's crew, then to Unassigned", async () => {
    getRouteForDate.mockResolvedValue(route([{ assignedCrew: 'Crew B' }]))
    expect((await getTodayForCrew(CREW)).crewLabel).toBe('Crew B')

    getRouteForDate.mockResolvedValue(route([{ assignedCrew: null }]))
    expect((await getTodayForCrew(CREW)).crewLabel).toBe('Unassigned')
  })
})

describe('note presets', () => {
  it('offers tappable presets, because typing with wet gloves does not happen', async () => {
    const { notePresetsFor } = await import('./visits')
    for (const type of ['mowing', 'snow', 'treatment']) {
      const presets = notePresetsFor(type)
      expect(presets.length).toBeGreaterThan(0)
      expect(presets.every((p) => p.id !== '' && p.label !== '')).toBe(true)
    }
  })
})

describe('last-visit context (TURF-007 seam)', () => {
  it('renders no panel until the lookback query exists, rather than inventing one', async () => {
    getRouteForDate.mockResolvedValue(route([{}]))
    expect((await getTodayForCrew(CREW)).currentVisit?.lastVisit).toBeNull()
  })

  it('builds the day without a storage adapter configured', async () => {
    getRouteForDate.mockResolvedValue(route([{}]))
    const day = await getTodayForCrew(CREW, {})
    expect(day.currentVisit).not.toBeNull()
  })
})

// TURF-014: a 4am plow stop offering "Extra trimming" teaches a crew the list is not for them.
describe('notePresetsFor', () => {
  it('gives a snow stop plow notes and none of the mowing ones', async () => {
    const { notePresetsFor } = await import('./visits')
    const ids = notePresetsFor('snow').map((preset) => preset.id)
    expect(ids).toContain('pile-space-limited')
    for (const mowingOnly of ['extra-trimming', 'irrigation-issue', 'debris-hauled', 'turf-issue']) {
      expect(ids).not.toContain(mowingOnly)
    }
  })

  it('keeps the mowing list for mowing, and for a day with no current stop', async () => {
    const { notePresetsFor } = await import('./visits')
    expect(notePresetsFor('mowing').map((preset) => preset.id)).toContain('extra-trimming')
    expect(notePresetsFor(undefined).map((preset) => preset.id)).toContain('extra-trimming')
  })

  it('gives a treatment stop no mowing-only notes', async () => {
    const { notePresetsFor } = await import('./visits')
    expect(notePresetsFor('treatment').map((preset) => preset.id)).not.toContain('extra-trimming')
  })
})

describe('the names carried from the previous stop (TURF-069)', () => {
  beforeEach(() => getPreviousStopNames.mockReset().mockResolvedValue('Sam, Alex'))

  it('are looked up for the current stop, counting from arrival once the crew is on site', async () => {
    const arrivalAt = new Date('2026-08-20T14:00:00Z')
    getRouteForDate.mockResolvedValue(route([{ visitId: 'here', status: 'in_progress', arrivalAt }]))
    expect((await getTodayForCrew(CREW)).carriedNames).toBe('Sam, Alex')
    expect(getPreviousStopNames).toHaveBeenCalledWith(CREW, 'here', arrivalAt)
  })

  it('are not looked up when there is no stop to put them on', async () => {
    getRouteForDate.mockResolvedValue([])
    expect((await getTodayForCrew(CREW)).carriedNames).toBeNull()
    expect(getPreviousStopNames).not.toHaveBeenCalled()
  })
})
