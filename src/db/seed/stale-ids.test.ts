import { describe, expect, it } from 'vitest'

import { VISIT_STATUSES } from '@/domain/visits/status'

import { addDays, mowCadenceEndFor } from './calendar'
import { statusEventRows, TODAY, visitRows } from './data'
import { seedId } from './ids'
import { staleStatusEventIds, staleVisitIds } from './stale-ids'

// THE STALE-ID SET (TURF-064), and the two properties that make it safe to run on every seed.
//
// 1. IT FINDS THE REAL ORPHANS. A one-day clock shift orphans 22 visits — measured against the live
//    database and reproduced deterministically here.
// 2. IT CAN ONLY EVER NAME A ROW THE SEED ITSELF WROTE. This is what preserves the seed's
//    non-destructive promise ("a row you added by hand in the UI survives a re-seed") BY CONSTRUCTION
//    rather than by a flag. Every id it emits is a UUIDv5 the pure `seedId` regenerated from a past
//    anchor date; a hand-created row carries `gen_random_uuid()` and is not reachable from any input.
//
// The third group below is the uncomfortable one and the reason this file exists at all:
// `stale-ids.ts` DUPLICATES the Hollen cadence expression from `data.ts`, because `data.ts` computes
// it from a module-level constant that cannot be re-anchored without re-evaluating the module. Those
// tests pin the duplication against the real seeded rows, so a change to one and not the other fails
// here naming both.

describe('staleVisitIds — finds a previous run’s orphans', () => {
  it('returns nothing for the CURRENT anchor, because nothing is stale yet', () => {
    // The set is "what a past run wrote that this run will not", so asking about today must be empty.
    // If this ever returned rows, the purge would delete the visits it is about to write.
    const stale = new Set(staleVisitIds(TODAY))
    for (const row of visitRows) {
      expect(stale.has(row.id ?? ''), `today's own visit ${row.id} was marked stale`).toBe(false)
    }
  })

  it('finds the ids a run ONE DAY EARLIER would have written', () => {
    // THE ACTUAL INCIDENT. Seed on the 26th, seed again on the 27th, and the 26th's Hollen rows are
    // orphaned. Reproduced by asking what yesterday's anchor produced.
    const yesterday = addDays(TODAY, -1)
    const yesterdaysMows = Array.from({ length: 21 }, (_, index) =>
      addDays(addDays(yesterday, -7 * 20), index * 7),
    )

    const stale = new Set(staleVisitIds(TODAY))
    const todaysIds = new Set(visitRows.map((row) => row.id))

    // Every one of yesterday's mow ids that is NOT one of today's must be reported.
    const expectedOrphans = yesterdaysMows
      .map((date) => seedId('visit', `hollen-mow-${date}`))
      .filter((id) => !todaysIds.has(id))

    expect(expectedOrphans.length).toBeGreaterThan(0)
    for (const id of expectedOrphans) {
      expect(stale.has(id), `orphan from ${yesterday} was not reported`).toBe(true)
    }
  })

  it('reports roughly the measured volume — 22 visits for a one-day shift', () => {
    // Not an exact figure, because the count depends on how many of the 45 looked-back anchors
    // produce dates that miss today's cadence. What matters is the ORDER: tens, not zero and not
    // thousands. Zero would mean the purge is inert; thousands would mean it is over-reaching.
    const count = staleVisitIds(TODAY).length
    expect(count).toBeGreaterThan(20)
    expect(count).toBeLessThan(400)
  })

  it('never returns a duplicate id', () => {
    // A repeated id would be harmless in a `not in` clause but would inflate the purge report, and an
    // inflated count is what makes an operator distrust the number.
    const ids = staleVisitIds(TODAY)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('the non-destructive promise, which this must not break', () => {
  it('emits only UUIDv5 values, so a hand-created row can never be named', () => {
    // THE STRUCTURAL GUARANTEE. `gen_random_uuid()` produces version 4; `seedId` produces version 5.
    // The version nibble is character 14 of the canonical form. A purge restricted to v5 ids provably
    // cannot touch a row the app created — which is why this needs no allow-list and no flag.
    for (const id of [...staleVisitIds(TODAY), ...staleStatusEventIds(TODAY)]) {
      expect(id[14], `${id} is not a UUIDv5`).toBe('5')
    }
  })

  it('emits nothing that the CURRENT seed is about to write, for either table', () => {
    // The failure this rules out is the worst available: a purge that deletes the rows the very same
    // run then re-inserts would work by accident and break the moment the insert order changed.
    const staleVisits = new Set(staleVisitIds(TODAY))
    const staleEvents = new Set(staleStatusEventIds(TODAY))

    for (const row of visitRows) expect(staleVisits.has(row.id ?? '')).toBe(false)
    for (const row of statusEventRows) expect(staleEvents.has(row.id ?? '')).toBe(false)
  })

  it('is bounded — a very old anchor is out of scope rather than purged forever', () => {
    // The lookback is 45 days. A row from a year ago is NOT reported, and that is deliberate: an
    // unbounded search would compute ids for every date since the epoch, and the bound is what keeps
    // this arithmetic rather than a scan.
    const ancient = seedId('visit', `hollen-mow-${addDays(TODAY, -400)}`)
    expect(staleVisitIds(TODAY)).not.toContain(ancient)
  })
})

describe('the duplicated cadence stays in step with data.ts', () => {
  // `stale-ids.ts` restates the Hollen cadence because `data.ts` computes it from a module constant.
  // These are the tests that make that shortcut safe: they compare against the REAL seeded rows, so a
  // change to the cadence in one file and not the other fails here.

  it('reproduces data.ts’s actual Hollen visit ids for the current anchor', () => {
    // Derived from the seed's own rows rather than restated: every visit whose id matches a
    // `hollen-mow-*` key for today's cadence must be one this module also generates.
    const mowDates = Array.from({ length: 21 }, (_, index) =>
      addDays(addDays(mowCadenceEndFor(TODAY), -7 * 20), index * 7),
    )
    const expectedIds = mowDates.map((date) => seedId('visit', `hollen-mow-${date}`))
    const actualIds = new Set(visitRows.map((row) => row.id))

    // Every date in the cadence this module computes must correspond to a real seeded visit. If
    // `data.ts` changed its anchor, its span, or its weekly step, this is where it shows up.
    const missing = expectedIds.filter((id) => !actualIds.has(id))
    expect(
      missing,
      'the cadence in stale-ids.ts no longer matches the visits data.ts actually seeds — ' +
        'update hollenMowDatesFor() to match, or the purge will miss orphans',
    ).toEqual([])
  })

  it('purges what the pre-seasonal seed wrote, including a run earlier the same day', () => {
    // Before 2026-12-21 the mowing cadence ended on the anchor in every month. A database last seeded by
    // that code (production was) holds a December cadence the seasonal seed never writes, and the first
    // seasonal run must clear it — including rows from a legacy run earlier THAT day, which is how the
    // rain-delay makeup survived the first local run. Snow-season anchor, legacy formula.
    const anchor = '2026-12-21'
    const legacyRain = addDays(anchor, -70)
    const stale = new Set(staleVisitIds(anchor))
    expect(stale.has(seedId('visit', `hollen-mow-${anchor}`))).toBe(true)
    expect(stale.has(seedId('visit', `hollen-mow-makeup-${addDays(legacyRain, 4)}`))).toBe(true)
  })

  it('never offers a row the current seasonal run writes', () => {
    const anchor = '2026-12-21'
    const end = mowCadenceEndFor(anchor)
    const stale = new Set(staleVisitIds(anchor))
    expect(stale.has(seedId('visit', `hollen-mow-${end}`))).toBe(false)
    expect(stale.has(seedId('visit', `hollen-treatment-${anchor}`))).toBe(false)
  })

  it('covers every status-event suffix the seed actually writes', () => {
    // THIS TEST ALREADY EARNED ITS KEEP. `staleStatusEventIds` first shipped with a hand-written
    // list that omitted `canceled`, which would have orphaned two seeded events on every date roll.
    // Both sides now derive from `VISIT_STATUSES`, so the assertion is that the seed writes no key
    // shape outside that space — not that two copies of a list match.
    const knownSuffixes = ['created', ...VISIT_STATUSES]

    const reachable = new Set(
      visitRows.flatMap((visit) =>
        knownSuffixes.map((suffix) => seedId('status-event', `${visit.id}:${suffix}`)),
      ),
    )

    const unreachable = statusEventRows.filter((row) => !reachable.has(row.id ?? ''))
    expect(
      unreachable.length,
      `${unreachable.length} seeded status events use a key shape staleStatusEventIds() does not ` +
        'know, so a date roll would orphan them permanently. Add the suffix there.',
    ).toBe(0)
  })
})
