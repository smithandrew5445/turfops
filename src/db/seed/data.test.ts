import { describe, expect, it } from 'vitest'

import { addDays } from './calendar'
import { IS_SNOW_SEASON, propertyRows, TODAY, visitRows } from './data'
import { seedId } from './ids'
import { assignmentRows, equipmentDailyLogRows, RIGHT_SIZING_SWAP_DATE } from './equipment'
import { MIN_SAMPLE_FOR_RATE } from '@/components/office/job-costing-view-model'
import { CREW_A } from './accounts'

// INVARIANTS THE SEED MUST HOLD ON EVERY DAY IT IS RUN, not just the day it was written.
//
// WHY THIS FILE EXISTS. `TODAY = businessLocalDate()`, so most of the seed's dates are derived from the
// run date — deliberately, because a demo whose current stop is always "today" is the whole reason the
// owner can open it any morning and see live work. The failure mode that creates is subtle: a date that
// is HARDCODED while the dates around it drift stays correct for a few days and then quietly becomes
// nonsense.
//
// That is not hypothetical. `hollenMakeupId` was `date: '2026-06-22'` while the rain-out it makes up for
// drifts with the cadence. Computed forward: a seed run on 2026-08-31 put the skip and its own makeup on
// the SAME day, and from 2026-09-01 the makeup PRECEDED the skip — "skipped Jun 23, rescheduled to
// Jun 22" on the deployment a hiring manager sees. Six days of runway from when it was written, and
// nothing caught it: the e2e asserts only that *a* reschedule link exists.
//
// So these tests assert RELATIONSHIPS between seeded dates rather than the dates themselves. A test
// asserting `date === '2026-06-22'` would have passed throughout and proven nothing.

describe('the seeded reschedule chain', () => {
  it('always points forward in time', () => {
    // THE INVARIANT THE BUG BROKE. A visit rescheduled to an EARLIER date is not a rain delay, it is a
    // corrupted record — and it is rendered on the property activity thread as a chain a reader follows.
    const rescheduled = visitRows.filter(
      (visit): visit is typeof visit & { rescheduledToVisitId: string } =>
        typeof (visit as { rescheduledToVisitId?: unknown }).rescheduledToVisitId === 'string',
    )

    // Guard against the test silently passing on an empty set — the seed is supposed to demonstrate this
    // feature, so zero chains means the fixture stopped covering it.
    expect(rescheduled.length).toBeGreaterThan(0)

    for (const original of rescheduled) {
      const replacement = visitRows.find((visit) => visit.id === original.rescheduledToVisitId)
      expect(replacement, `no replacement row for ${original.scheduledDate}`).toBeDefined()
      if (replacement === undefined) continue
      expect(
        replacement.scheduledDate > original.scheduledDate,
        `replacement ${replacement.scheduledDate} must be AFTER the skipped ${original.scheduledDate}`,
      ).toBe(true)
    }
  })

  it('does not put a skip and its replacement on the same day', () => {
    // The 2026-08-31 case specifically. Not caught by "forward in time" if that used >=, which is why
    // the assertion above is a strict inequality and this states the reason separately.
    for (const original of visitRows) {
      const id = (original as { rescheduledToVisitId?: unknown }).rescheduledToVisitId
      if (typeof id !== 'string') continue
      const replacement = visitRows.find((visit) => visit.id === id)
      if (replacement === undefined) continue
      expect(replacement.scheduledDate).not.toBe(original.scheduledDate)
    }
  })
})

describe('the seeded day is shaped for the demo', () => {
  // These are the facts the crew and office screens are built to show. They are asserted as SHAPE
  // (at least one of each) rather than as counts, because the number of stops legitimately changes with
  // the weekday — which is the other half of TURF-046.

  /**
   * THE MESSAGE IS THE FEATURE HERE, NOT THE ASSERTION (TURF-062).
   *
   * These assertions already existed and were already correct. What the ticket is actually about is
   * what they SAY when they fail, because the failure mode is not a code regression — it is stale data.
   *
   * `TODAY` is clock-derived (`businessLocalDate()`). Cross a date boundary without re-seeding and
   * today's route legitimately empties out, at which point roughly ten e2e tests fail on MISSING DATA
   * while looking exactly like broken code: a crew screen with no current stop, a board with no
   * actionable rows, a completion flow with nothing to complete. That has cost real debugging time
   * repeatedly — twice in one day — and each time the tell was buried in a bare
   * `expected [] to have a length of 1`, which sends the reader into the app instead of into the seed.
   *
   * So every assertion below carries this diagnosis. One fast unit test now names the cause and the
   * remedy, before the e2e suite has a chance to mislead anyone.
   *
   * WHAT THIS DOES AND DOES NOT CATCH, measured rather than assumed, because the ticket's premise was
   * partly wrong and the difference matters. I shifted `TODAY` forward a year and then pinned it to a
   * literal 2020 date; these assertions passed BOTH times. That is correct behaviour: today's rows are
   * anchored TO `TODAY`, so they move with it, and the seed is self-consistent by construction.
   *
   * So this cannot detect a date roll from the seed module alone — nothing in this file can, because the
   * drift is between the seed and the DATABASE, not inside the seed. What it does catch is the seeded
   * day losing its SHAPE: no work at all, no in-progress row, or a one-sided day. Verified by flipping
   * the `in_progress` row to `scheduled`, which fails with the message above.
   *
   * The database half is where the real trap lives, and `db:reset-demo` is what resolves it. That is why
   * the message leads with the remedy rather than with a diagnosis it cannot actually make.
   */
  const STALE_SEED_HINT =
    `The seed's clock-derived TODAY is now ${TODAY} and the rows anchored to it no longer match the ` +
    'database. This is STALE SEED DATA, not a code regression — the app is fine. Run `npm run db:seed` ' +
    'then `npm run db:reset-demo` and re-run. If this fails immediately after seeding, the anchoring ' +
    'in src/db/seed/data.ts is genuinely broken and the e2e failures that follow will be real.'

  it('has work scheduled today at all, so the demo has a route to show', () => {
    // THE FIRST THING TO FAIL on a date roll, and deliberately ahead of the shape assertions below:
    // an empty day makes all of them fail at once, and this one says why in one line.
    const today = visitRows.filter((visit) => visit.scheduledDate === TODAY)
    expect(today.length, `Today has NO seeded visits. ${STALE_SEED_HINT}`).toBeGreaterThan(0)
  })

  it('has exactly one visit in progress, so "who is on site" has something to show', () => {
    const inProgress = visitRows.filter(
      (visit) => visit.scheduledDate === TODAY && visit.status === 'in_progress',
    )
    // ONE, not "at least one": the office board renders a single live row and the crew screen needs
    // exactly one open visit to close out. Two would make both screens ambiguous.
    //
    // This row is load-bearing for five e2e specs — screens, board, crew-size, offline-queue and
    // timestamp-correction all need a stop they can close out.
    expect(
      inProgress,
      `Today has ${inProgress.length} in-progress visits, expected exactly 1. ${STALE_SEED_HINT}`,
    ).toHaveLength(1)
  })

  it('has both completed and scheduled work today, so the day looks mid-route', () => {
    const today = visitRows.filter((visit) => visit.scheduledDate === TODAY)
    const complete = today.filter((visit) => visit.status === 'complete').length
    const scheduled = today.filter((visit) => visit.status === 'scheduled').length

    // BOTH HALVES, because several e2e assertions derive counts from the terminal/non-terminal split —
    // board.spec.ts asserts `actionable + terminal === total` precisely so a one-sided day fails loudly.
    expect(
      complete,
      `Today has no COMPLETED visits, so the day does not look mid-route. ${STALE_SEED_HINT}`,
    ).toBeGreaterThan(0)
    expect(
      scheduled,
      `Today has no SCHEDULED visits, so there is no upcoming work to render. ${STALE_SEED_HINT}`,
    ).toBeGreaterThan(0)
  })

  it('never schedules a visit before its own creation story makes sense', () => {
    // A cheap sanity check on the cadence helpers: no seeded visit lands on a date that is not a real
    // ISO date, which is how an off-by-one in `addDays` or `weeklyFrom` would first surface.
    for (const visit of visitRows) {
      expect(visit.scheduledDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(Number.isNaN(Date.parse(visit.scheduledDate))).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// The seeded odometer readings (TURF-060)
// ---------------------------------------------------------------------------

describe('the seeded odometer readings stay honest', () => {
  it('records nothing for TODAY, which is what makes both screens demo a real state', () => {
    // THE LOAD-BEARING INVARIANT, and the reason the ticket originally said "no seed data" at all.
    //
    // With today absent, the crew prompt opens the way it actually opens on a real evening — a
    // prefilled start from yesterday and an empty end — and the office gap report reports "no reading
    // for Truck 1 today", which is TRUE. Seed a row for today and BOTH screens start demonstrating a
    // state that never occurs in use, which is worse than having no demo data at all.
    const todaysRows = equipmentDailyLogRows.filter((row) => row.logDate === TODAY)
    expect(
      todaysRows,
      `The seed now writes an odometer reading for TODAY (${TODAY}). That makes the crew prompt open ` +
        'already-filled and the office gap report show a kept record, so neither screen shows the ' +
        'state a real evening produces. See the note in src/db/seed/equipment.ts.',
    ).toHaveLength(0)
  })

  it('ends YESTERDAY, so there is something to prefill from', () => {
    // The other half of the same rule: absent today, but present the day before, or the crew screen
    // opens blank and the prefill — the whole justification for keeping a start column — is undemoed.
    const dates = equipmentDailyLogRows.map((row) => row.logDate)
    expect(dates).toContain(addDays(TODAY, -1))
  })

  it('leaves Truck 2 with no readings, because it has no open assignment', () => {
    // Truck 2 (`EQ_F350`) is a realistic backup truck with no `crew_equipment_assignments` row. Giving
    // it readings would invent the assignment history the ticket explicitly says not to invent, and it
    // is the case the derived-crew query has to handle without failing.
    const equipmentIds = new Set(equipmentDailyLogRows.map((row) => row.equipmentId))
    expect(equipmentIds.size).toBe(1)
  })

  it('never runs the odometer backwards within a row', () => {
    // Mirrors `equipment_daily_logs_end_not_before_start`. A seed that violated its own CHECK would
    // fail every integration file at once, which reads like a harness problem rather than a data typo.
    for (const row of equipmentDailyLogRows) {
      const start = row.odometerStartMiles
      const end = row.odometerEndMiles
      if (start === null || start === undefined) continue
      if (end === null || end === undefined) continue
      expect(end, `${row.logDate} runs backwards: ${start} -> ${end}`).toBeGreaterThanOrEqual(start)
    }
  })

  it('pairs every reading with its source, as the CHECK constraints require', () => {
    // `equipment_daily_logs_start_paired` / `_end_paired`. A reading without its source cannot be
    // audited once telematics writes to the same columns.
    for (const row of equipmentDailyLogRows) {
      expect((row.odometerStartMiles ?? null) === null).toBe(
        (row.odometerStartSource ?? null) === null,
      )
      expect((row.odometerEndMiles ?? null) === null).toBe((row.odometerEndSource ?? null) === null)
    }
  })

  it('keeps the deliberate unlogged-miles gap', () => {
    // A chain where every start equals the previous end reads as generated. One real discrepancy is
    // what makes it look like a log somebody actually kept. Asserted so a future "tidy up the seed"
    // has to delete a test that explains why the gap is there.
    //
    // NOTE WHAT THIS DOES NOT CLAIM. The discrepancy is FORWARDS (112,131 -> 112,171), and the office
    // gap report deliberately does not flag that direction — see `odometer-gaps.ts`. So this is
    // realism in the seed, not coverage of the report's discontinuity rule, which
    // `odometer-gaps.test.ts` covers directly without a database.
    const sorted = [...equipmentDailyLogRows].sort((a, b) => a.logDate.localeCompare(b.logDate))
    const discontinuities = sorted.filter((row, index) => {
      if (index === 0) return false
      const previousEnd = sorted[index - 1]?.odometerEndMiles ?? null
      return previousEnd !== null && row.odometerStartMiles !== previousEnd
    })

    expect(
      discontinuities.length,
      'The seeded readings now form an unbroken chain, so the office gap report has no real ' +
        'unlogged-miles case to surface. See src/db/seed/equipment.ts.',
    ).toBeGreaterThan(0)
  })
})

describe('every seeded visit id is unique', () => {
  // THE GUARD THAT WAS MISSING, and it is the cheapest one in this file.
  //
  // FOUND THE HARD WAY on 2026-08-28. `addScheduled({ key: 'hollen-mow-2026-08-28', … })` was a
  // hardcoded literal, and `HOLLEN_MOW_DATES` ends ON TODAY — so the moment the clock reached that
  // date, the cadence loop generated the same key. Same key means the same deterministic UUIDv5,
  // which means two rows with one primary key in a single upsert, which Postgres rejects with
  // SQLSTATE 21000. **The whole seed died.** Not a wrong row, not a drifted date: no seed at all,
  // on the one database the public demo runs from.
  //
  // Every other test in this file asserts a RELATIONSHIP between dates, which is the right instinct
  // and is why the makeup-date bomb was caught. None of them asserted the flat, structural thing —
  // that the 71 rows are 71 distinct rows. It costs one line and it fails on the day the collision
  // is introduced rather than on the day the calendar reaches it.
  it('has no duplicate ids, so the upsert cannot hit SQLSTATE 21000', () => {
    const ids = visitRows.map((row) => row.id)
    const counts = new Map<string, number>()
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
    const duplicated = [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id)

    expect(
      duplicated,
      `these visit ids appear more than once, so one seeded key collides with another — usually a hardcoded date that the derived cadence has now caught up with. Derive the key from TODAY instead: ${duplicated.join(', ')}`,
    ).toEqual([])
  })

  it('checks a non-trivial number of rows, so it cannot pass vacuously', () => {
    // THE GUARD ON THE GUARD. An empty `visitRows` satisfies "no duplicates" perfectly, which is the
    // exact failure shape these structural checks exist to catch.
    expect(visitRows.length).toBeGreaterThan(50)
  })

  it('keeps no seeded visit beyond a week past today, so the cadence cannot collide again', () => {
    // THE ROOT CAUSE, pinned directly rather than only its symptom. The collision was possible
    // because a FIXED future date sat inside a range the derived cadence walks through. Any seeded
    // visit far in the future is either a literal (which will drift into the cadence) or derived
    // from TODAY (which cannot) — and the only legitimate future row in this demo is Hollen's next
    // weekly mow at +7. A row further out is the smell that preceded the outage.
    //
    // ONE DERIVED EXCEPTION, in snow season only: the same `hollen-mow-<TODAY+7>` key carries Hollen's
    // spring cleanup, booked for April. It cannot collide with the cadence, which ends on Oct 31 in snow
    // season, and it is exempted BY ID so a second far-future row still fails here.
    const horizon = addDays(TODAY, 8)
    const springCleanupId = seedId('visit', `hollen-mow-${addDays(TODAY, 7)}`)
    const beyond = visitRows.filter(
      (row) => row.scheduledDate > horizon && !(IS_SNOW_SEASON && row.id === springCleanupId),
    )

    expect(
      beyond.map((row) => row.scheduledDate),
      'a seeded visit sits more than a week past today. If that date is a literal it will collide with the derived cadence the moment the clock reaches it — derive it from TODAY',
    ).toEqual([])
  })
})

// /costing's right-sizing sentence needs BOTH of Crew A's mowers past MIN_SAMPLE_FOR_RATE. The swap
// date was once a literal while the mows were clock-derived, so the calendar rolling quietly starved
// the smaller mower of visits and the sentence vanished from the demo. Counted the way the query
// joins: by crew, mowing, complete, and scheduled date inside the assignment window.
describe('the right-sizing experiment has enough mows on both machines', () => {
  const crewAMows = visitRows.filter(
    (v) => v.assignedCrew === CREW_A && v.serviceType === 'mowing' && v.status === 'complete',
  )

  it('splits Crew A at a date inside the seeded mowing history', () => {
    const released = assignmentRows.find((row) => row.releasedOn === RIGHT_SIZING_SWAP_DATE)
    expect(released?.crew).toBe(CREW_A)
    expect(RIGHT_SIZING_SWAP_DATE < TODAY).toBe(true)
  })

  it('quotes a rate on both sides of the swap', () => {
    const before = crewAMows.filter((v) => v.scheduledDate <= RIGHT_SIZING_SWAP_DATE)
    const after = crewAMows.filter((v) => v.scheduledDate > RIGHT_SIZING_SWAP_DATE)
    expect(before.length).toBeGreaterThanOrEqual(MIN_SAMPLE_FOR_RATE)
    expect(after.length).toBeGreaterThanOrEqual(MIN_SAMPLE_FOR_RATE)
  })
})

// TURF-086. The held property was archived too, so a stop on today's board was missing from the list.
describe('today’s stops are at properties still in service', () => {
  it('has no stop today at an archived property', () => {
    const archived = new Set(propertyRows.filter((p) => p.isActive === false).map((p) => p.id))
    const today = visitRows.filter((v) => v.scheduledDate === TODAY)
    expect(today.length).toBeGreaterThan(0)
    expect(today.filter((v) => archived.has(v.propertyId))).toEqual([])
  })
})
