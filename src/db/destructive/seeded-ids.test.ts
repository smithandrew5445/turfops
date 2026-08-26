import { describe, expect, it } from 'vitest'

import * as schema from '@/db/schema'

import { PURGE_ORDER, SEEDED_IDS } from './seeded-ids'

// THE TEST THAT KEEPS THE RESET HONEST AS THE SCHEMA GROWS.
//
// The reset only removes a stranger's rows from tables it knows about. A table added next slice with
// a Server Action behind it — `crew_members`, `agreements`, `invoices` — would be writable on the
// demo and invisible to the purge, which is TURF-036 reopened silently. So every table in the schema
// must be either purgeable or listed below with a reason, and adding one without deciding fails
// here rather than on the demo.

/** Tables the purge deliberately skips. A new entry needs a reason a reviewer can check. */
const NOT_PURGEABLE: Readonly<Record<string, string>> = {
  // Crew ids on a migrated database are the migration's random uuids, not the seed's derived ones,
  // so "not a seeded id" is false for a legitimate crew. Four RESTRICT references point here.
  crews: 'ids are migration-assigned; no write action creates one',
  // `division:write` and `user:manage` have no Server Action call sites, so no visitor can add a row.
  divisions: 'no write action; RESTRICT parent of visits and equipment',
  users: 'no write action; the seed owns both rows',
  accounts: 'no write action; cascades from users',
  // Auth bookkeeping. Sessions are pruned on expiry instead (src/db/maintenance/prune-sessions.ts);
  // deleting live ones would sign a crew out mid-route.
  sessions: 'pruned by expiry, not by seeded id',
  verifications: 'swept by Better Auth itself',
  rate_limits: 'transient counters; deleting them would reset the sign-in throttle',
  // Slice 3, and RESOLVED as of TURF-049 — but still exempt from PURGE_ORDER, for a reason that has
  // changed. The upload path now ships, and the gap this note used to warn about (an image on a SEEDED
  // article surviving a reset) was real: testing the upload left four such rows behind while
  // `db:reset-demo` reported success. It is now purged by `resetDemoDatabase` directly, with NO
  // keep-list, because the seed still writes no images — so every row present is a visitor's.
  //
  // It stays out of PURGE_ORDER because `purgeStrangers` refuses an empty seeded-id list, correctly:
  // there, an empty list means the seed module failed to load. Deleting everything is right here and
  // wrong there, so it is a separate statement rather than a special case inside that guard.
  // **Move it INTO PURGE_ORDER if the seed ever owns an image**, at which point a keep-list becomes
  // meaningful again.
  info_article_images: 'purged wholesale by resetDemoDatabase; seed owns none, so there is no keep-list',
  // TURF-060. The seed writes no odometer logs — the table starts empty, and fabricating plausible
  // readings would make the gap report show kept records that do not exist (ticket § Migration). An
  // office gap-report test sees "no reading for Truck 1 yesterday" and knows that is TRUE, not wondering
  // whether it is a bug or real. Every row present is a visitor's or a manually entered one.
  equipment_daily_logs: 'seed owns none; table starts empty per TURF-060 § Migration',
}

/**
 * Every `pgTable` the schema barrel exports, by SQL name.
 *
 * Read off Drizzle's own `drizzle:Name` symbol rather than a hand-maintained list — a hand-written
 * list is the thing this test exists to make unnecessary. The barrel also exports enums and column
 * helpers, hence the symbol probe rather than a plain `typeof === 'object'` check.
 */
function schemaTableNames(): string[] {
  const NAME = Symbol.for('drizzle:Name')
  const names: string[] = []
  for (const value of Object.values<unknown>(schema)) {
    if (value === null || typeof value !== 'object') continue
    if (!(NAME in value)) continue
    const name = (value as { [NAME]?: unknown })[NAME]
    if (typeof name === 'string') names.push(name)
  }
  return [...new Set(names)].sort()
}

describe('purge coverage', () => {
  it('finds the schema tables at all, so the check below cannot pass vacuously', () => {
    expect(schemaTableNames()).toContain('visits')
    expect(schemaTableNames().length).toBeGreaterThan(10)
  })

  it('accounts for every table in the schema as purgeable or deliberately exempt', () => {
    const purgeable = new Set(PURGE_ORDER.map((target) => target.name))

    const unaccounted = schemaTableNames().filter(
      (name) => !purgeable.has(name) && !(name in NOT_PURGEABLE),
    )

    // If this fails: a new table is writable on the demo and the reset will not clean it. Add it to
    // PURGE_ORDER (children before parents), or to NOT_PURGEABLE with a reason.
    expect(unaccounted).toEqual([])
  })

  it('lists no exemption for a table that no longer exists', () => {
    const live = new Set(schemaTableNames())
    expect(Object.keys(NOT_PURGEABLE).filter((name) => !live.has(name))).toEqual([])
  })
})

describe('seeded ids', () => {
  it('gives every purgeable table a non-empty id list', () => {
    // An empty list means `not in ()`, which deletes the whole table. `purgeStrangers` refuses it at
    // run time; this catches it at build time, where it is a five-second fix.
    for (const target of PURGE_ORDER) {
      expect(target.seededIds.length, `${target.name} has no seeded ids`).toBeGreaterThan(0)
    }
  })

  it('derives ids that are unique within each table', () => {
    for (const [table, ids] of Object.entries(SEEDED_IDS)) {
      expect(new Set(ids).size, `${table} has duplicate seeded ids`).toBe(ids.length)
    }
  })

  it('matches the demo the seed actually writes', () => {
    // Pinned to the verified live counts (docs/tickets/TURF-036). A drift here means the reset would
    // restore a different demo than the seed does.
    expect(SEEDED_IDS.customers).toHaveLength(10)
    expect(SEEDED_IDS.properties).toHaveLength(16)
    expect(SEEDED_IDS.equipment).toHaveLength(16)
    expect(SEEDED_IDS.divisions).toHaveLength(3)
  })

  it('orders the purge children before parents', () => {
    const position = (name: string): number => PURGE_ORDER.findIndex((target) => target.name === name)

    // Each pair is an `on delete restrict` FK: the parent deleted first aborts the transaction.
    expect(position('photos')).toBeLessThan(position('visits'))
    expect(position('visits')).toBeLessThan(position('properties'))
    expect(position('properties')).toBeLessThan(position('customers'))
    expect(position('crew_equipment_assignments')).toBeLessThan(position('equipment'))
  })
})
