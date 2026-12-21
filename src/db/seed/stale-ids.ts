import { VISIT_STATUSES } from '@/domain/visits/status'

import { addDays, mowCadenceEndFor } from './calendar'
import { TODAY } from './data'
import { seedId } from './ids'

// IDS THE SEED WROTE ON A PREVIOUS RUN AND WILL NEVER WRITE AGAIN (TURF-064).
//
// THE BUG. `TODAY = businessLocalDate()`, so the seed's anchor date moves at midnight. Three of its
// row keys interpolate a date derived from that anchor — Marge Hollen's 21-week mow cadence, its
// rain-out, and the makeup visit — and every id is a UUIDv5 of its key. So the seed run on the 27th
// writes a DIFFERENT set of primary keys than the run on the 26th, and because the seed is an upsert
// that deliberately never deletes, the 26th's rows simply stay.
//
// MEASURED, not theorised: after one seed run across a date boundary the database held 93 visits
// where the seed defines 71 — 22 orphans, plus 65 orphaned `visit_status_events` whose keys derive
// from the orphaned visit ids. Reproduced deterministically by shifting the clock one day and
// re-evaluating the module: exactly 22 ids orphan and 21 appear.
//
// WHAT IT COST. It surfaced as a Playwright strict-mode violation in an UNRELATED spec — two
// elements both reading `Reason: rain, 1.4" overnight` on the Hollen property record. That reads
// exactly like a component rendering a row twice, and the comment block above that assertion is
// about previous strict-mode violations from legitimate copy, which made the wrong explanation the
// plausible one. The real cause was two seeded rain-skip rows, one per day's anchor.
//
// WHY THIS RECOMPUTES RATHER THAN RECORDING. The obvious design is a metadata row storing the last
// anchor date. This does not need one: `seedId` is a PURE function of `(kind, key)` and every
// drifting key is a pure function of the anchor date, so the ids the seed would have produced on any
// past date are recomputable from nothing but arithmetic. No new table, no migration, and no state
// that can itself go stale or be missing on a database seeded before the mechanism existed.
//
// WHY IT IS SAFE TO RUN ALWAYS, which is the property that matters most. The seed is deliberately
// non-destructive — `src/db/seed/index.ts` promises "a row you added by hand in the UI survives a
// re-seed" — and that promise is load-bearing because this database doubles as the owner's real one.
// This purge cannot break it BY CONSTRUCTION rather than by a flag or an allow-list: the only ids it
// can ever emit are ones `seedId` regenerates from a past anchor date. A hand-created row carries a
// `gen_random_uuid()` value, which is not in the UUIDv5 namespace and cannot be produced by any
// input to `seedId`. `stale-ids.test.ts` asserts exactly that.

/**
 * How far back to look for a previous run's anchor.
 *
 * 45 DAYS, and the number is chosen from the failure mode rather than picked round. Too short and a
 * database left idle over a holiday keeps its orphans forever — the demo would carry a permanent
 * duplicate nobody could explain. Too long costs nothing but arithmetic: this is 45 iterations of
 * pure string math, no I/O, and the resulting id list is used in one `not in` clause.
 *
 * It is deliberately longer than the 21-week cadence is granular (weekly), so every anchor date that
 * could still have live rows in the window is covered.
 */
const LOOKBACK_DAYS = 45

/**
 * Marge Hollen's mow dates for a given anchor — the same expression `data.ts` uses.
 *
 * DUPLICATED DELIBERATELY, and this is the one uncomfortable part of the design, so it is stated
 * plainly rather than hidden. `data.ts` computes these from the module-level `TODAY`, so it cannot be
 * asked for a different anchor without re-evaluating the whole module. Re-evaluation is possible in a
 * test (`vi.resetModules()`), but doing it inside the seed's own run would mean importing a second
 * copy of every seed array to read three keys off it.
 *
 * The duplication is pinned by `stale-ids.test.ts`, which asserts that this function reproduces
 * `data.ts`'s ACTUAL ids for the current anchor. So if the cadence in `data.ts` changes and this does
 * not, a test fails naming both — which is the honest cost of the shortcut.
 */
function hollenMowDatesFor(cadenceEnd: string): string[] {
  return Array.from({ length: 21 }, (_, index) => addDays(addDays(cadenceEnd, -7 * 20), index * 7))
}

/** Every visit key whose spelling depends on the anchor date. The complete list — verified by
 *  grepping `data.ts` for interpolated keys, of which there are exactly three sites. */
function driftingVisitKeysFor(anchor: string, cadenceEnd: string): string[] {
  const mowDates = hollenMowDatesFor(cadenceEnd)
  // Week 11 of 21 is the rain-out, and the makeup lands four days later. Both mirror `data.ts`.
  const rainDate = mowDates[10] ?? mowDates[0]
  if (rainDate === undefined) return []
  const makeupDate = addDays(rainDate, 4)

  return [
    // The 21 weekly mows, one of which is the skip rather than a completion — the key is the same
    // shape either way, which is why one list covers both.
    ...mowDates.map((date) => `hollen-mow-${date}`),
    `hollen-mow-makeup-${makeupDate}`,
    // NEXT WEEK'S SCHEDULED MOW, and it is the one key here that drifts FORWARDS.
    //
    // It was `date: '2026-08-28'` hardcoded until 2026-08-28, when the cadence — which ends ON TODAY
    // — generated the identical key and killed the seed with SQLSTATE 21000. Deriving it as
    // `TODAY + 7` fixed that and created this second obligation: a forward-drifting key leaves an
    // orphan behind exactly like a backward-drifting one, and `staleVisitIds` walks the anchor
    // BACKWARDS only. Seeding on day N writes N+7; seeding again on N+1 writes N+8 and, without this
    // entry, N+7 stays. Caught by `integration/stale-anchor-purge.test.ts` reporting 72 visits where
    // the seed defines 71 — one row, which is exactly what an unnoticed leak looks like on day one.
    //
    // No special casing is needed for the direction: `staleVisitIds` subtracts everything the CURRENT
    // anchor produces, so day N's `TODAY + 7` is only ever returned as stale by a later run whose own
    // +7 is a different date. The set arithmetic handles both directions once the key is listed.
    `hollen-mow-${addDays(anchor, 7)}`,
    // TODAY'S GRUB TREATMENT (the materials capture's visible stop). Keyed on the anchor itself, so it
    // drifts every single run — the most aggressive drift of anything in this list, and therefore the
    // one that would leave an orphan per day if omitted. Listed the moment it was added rather than
    // after `stale-anchor-purge.test.ts` caught it, which is what happened with the +7 mow above.
    `hollen-treatment-${anchor}`,
    // The scheduled pre-emergent on the no-salt property. Same anchor-keyed drift as the line above.
    `cofield-treatment-${anchor}`,
  ]
}

/**
 * The visit ids a previous run wrote that the CURRENT run will not.
 *
 * Set arithmetic, and the direction is what makes it narrow: everything the current anchor produces
 * is subtracted, so a date that happens to appear in both windows is never returned. Only a genuine
 * orphan survives the filter.
 */
export function staleVisitIds(today: string = TODAY): readonly string[] {
  // CURRENT is only what THIS run writes: the cadence ends at `mowCadenceEndFor(today)`, which is the
  // expression `HOLLEN_MOW_DATES` in data.ts uses (pinned by stale-ids.test.ts).
  const current = new Set(
    driftingVisitKeysFor(today, mowCadenceEndFor(today)).map((key) => seedId('visit', key)),
  )

  const stale = new Set<string>()
  // FROM 0, NOT 1: a legacy run earlier TODAY (the nightly reset on old code, then a deploy and a
  // re-seed the same afternoon) wrote rows keyed on today's anchor under the old formula. Measured on
  // the first seasonal run: the rain-delay makeup from this morning's legacy seed survived the purge.
  // For daysBack 0 the new-formula candidates are exactly `current`, so only legacy rows can surface.
  for (let daysBack = 0; daysBack <= LOOKBACK_DAYS; daysBack += 1) {
    const anchor = addDays(today, -daysBack)
    // A PAST RUN MAY HAVE USED EITHER CADENCE, so both are candidates. Before the seed went seasonal
    // (2026-12-21) the cadence ended on the anchor itself in every month, and a database last seeded
    // by that code, as production was, holds those rows. Recognising only the new formula would
    // orphan them on the first seasonal run, which is TURF-064 again. Listing the legacy formula is
    // free: it only emits `seedId` values, and anything the current run writes is subtracted.
    const candidates = new Set([
      ...driftingVisitKeysFor(anchor, mowCadenceEndFor(anchor)),
      ...driftingVisitKeysFor(anchor, anchor),
    ])
    for (const key of candidates) {
      const id = seedId('visit', key)
      if (!current.has(id)) stale.add(id)
    }
  }

  return [...stale]
}

/**
 * The status-event ids belonging to those visits.
 *
 * THEY DRIFT TRANSITIVELY, which is why they need their own list rather than cascading. Their keys
 * are `${visit.id}:${suffix}` (see `data.ts` around the status-event builders), so an orphaned visit
 * takes its events' ids with it — and they accounted for 65 of the 87 orphaned rows measured.
 *
 * Not left to the FK cascade, for two reasons: `visit_status_events` does cascade from `visits`, so
 * deleting the visit would take them — but the purge deletes CHILDREN FIRST to satisfy the other
 * `restrict` FKs in the graph, and an explicit list means the report can say how many events went
 * rather than reporting a silent side effect.
 *
 * THE SUFFIXES ARE DERIVED FROM `VISIT_STATUSES`, NOT LISTED. `data.ts` builds these keys as
 * `${visit.id}:created` plus `${visit.id}:${visit.status}` (plus `:in_progress` for a completion), so
 * the suffix space is exactly "created" plus every member of the status enum.
 *
 * A HAND-WRITTEN LIST GOT THIS WRONG ON THE FIRST ATTEMPT. I wrote
 * `['created', 'in_progress', 'complete', 'skipped']` and omitted `canceled`, which would have left
 * two seeded events orphaned forever on every date roll. `stale-ids.test.ts` caught it by deriving the
 * reachable set from the real seeded rows — so the fix is to derive here too, and then a status added
 * to the enum is covered the day it exists rather than the day someone remembers this file.
 *
 * Generating a few unused ids (a scheduled visit has no `:complete` event) is free: they simply do not
 * match any row in the `not in` clause.
 */
/**
 * The odometer-reading ids a previous run wrote that the current run will not (TURF-064).
 *
 * `equipment.ts` keys these `f250:${logDate}` where the date is `TODAY - daysAgo`, so they drift for
 * exactly the same reason the Hollen visits do.
 *
 * THIS ONE IS NOT MERELY UNTIDY — IT BROKE THE SEED. The key was originally `f250:${daysAgo}`, a stable
 * id carrying a drifting date, so the second run across a boundary tried to move row `f250:6` onto a
 * date row `f250:5` already occupied and died on
 * `equipment_daily_logs_equipment_date_unique`. Re-keying by date fixed the collision and created this
 * stale set as the consequence.
 *
 * The window is the seed's own span (6 days back) widened to the shared lookback, so a database idle
 * for a few weeks still gets cleaned.
 */
export function staleEquipmentLogIds(today: string = TODAY): readonly string[] {
  // The seed writes 1..6 days back; anything further out was never written by any recent anchor.
  const SEED_SPAN_DAYS = 6

  const current = new Set(
    Array.from({ length: SEED_SPAN_DAYS + 1 }, (_, daysAgo) =>
      seedId('equipment-daily-log', `f250:${addDays(today, -daysAgo)}`),
    ),
  )

  const stale = new Set<string>()
  for (let daysBack = 1; daysBack <= LOOKBACK_DAYS + SEED_SPAN_DAYS; daysBack += 1) {
    const id = seedId('equipment-daily-log', `f250:${addDays(today, -daysBack)}`)
    if (!current.has(id)) stale.add(id)
  }

  return [...stale]
}

export function staleStatusEventIds(today: string = TODAY): readonly string[] {
  const suffixes = ['created', ...VISIT_STATUSES]

  const ids: string[] = []
  for (const visitId of staleVisitIds(today)) {
    for (const suffix of suffixes) {
      ids.push(seedId('status-event', `${visitId}:${suffix}`))
    }
  }
  return ids
}
