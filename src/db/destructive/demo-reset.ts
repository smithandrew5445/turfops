import { type SQL, notInArray, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'

import type { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { infoArticles, infoCategories } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'
import { assistRows, customerRows, photoRows, propertyRows, statusEventRows, visitRows } from '@/db/seed/data'
import { assignmentRows, equipmentRows } from '@/db/seed/equipment'
import { infoArticleRows, infoCategoryRows } from '@/db/seed/info'

import { PURGE_ORDER } from './seeded-ids'

// THE DESTRUCTIVE PATH THE SEED DELIBERATELY IS NOT (TURF-036).
//
// `src/db/seed/index.ts` never deletes, which is correct for a database that doubles as the owner's
// real one — and is exactly why it cannot clean up after a visitor. This module is the separate,
// unmistakably-named counterpart: it DELETES ROWS. It is never imported by the seed and the seed is
// never imported by it.
//
// TWO HALVES, because a visitor can degrade the demo in two different ways and only one of them is
// a new row:
//
//   1. PURGE — delete every row in a visitor-writable table whose id is not one the seed owns.
//      That is the customer they invented and the visit they booked.
//   2. RESTORE — re-upsert the seed's own rows over whatever the visitor left in them. That is the
//      crew note they rewrote and the visit they cancelled. No delete can fix these; the row is
//      supposed to be there, it is the columns that are wrong.
//
// Purge before restore, and inside ONE transaction: a purge that committed alone would leave the
// demo emptier than either state, and half of a restore is a demo with a dangling reschedule chain.
//
// WHY THE UPSERT MECHANICS ARE WRITTEN AGAIN HERE rather than imported from the seed. Importing
// `seed()` is not possible: `src/db/seed/index.ts` calls `db.transaction` at module scope, so
// importing it RUNS it — and a `seed()` export refactored out of that file would be a change to the
// file this ticket is forbidden to change. The row DATA is imported (`./data`, `./equipment` are
// pure arrays with no side effects), so the two paths can never disagree about what the demo
// contains; only about how it is written. That is the narrower duplication of the two available,
// and it is the cost of leaving the seed untouched.

/** How much moved, for the operator-facing log and for the cron response body. */
export type ResetReport = {
  readonly purged: readonly { table: string; rows: number }[]
  readonly restored: readonly { table: string; rows: number }[]
}

type Writer = Pick<typeof db, 'insert' | 'delete' | 'select'>

/**
 * Delete every row a visitor added, then put the seeded rows back the way the seed wrote them.
 *
 * Takes a writer rather than reaching for the module-level `db` so the caller owns the transaction
 * — and because a `db.*` call from inside `db.transaction` self-deadlocks silently on the max:1
 * pool (docs/standards.md § Database access).
 *
 * THE CALLER IS RESPONSIBLE FOR THE ALLOW-LIST CHECK. `assertDisposableDatabase` is not called here
 * on purpose: this function receives a writer and has no way to know what connection string is
 * behind it, so a check in here would be reassurance rather than a guarantee. Both entry points —
 * the CLI script and the cron route — assert first, and each has a test proving the refusal.
 */
export async function resetDemoDatabase(writer: Writer): Promise<ResetReport> {
  const purged: { table: string; rows: number }[] = []
  const restored: { table: string; rows: number }[] = []

  // A reschedule points one visit at another (`visits.rescheduled_to_visit_id`), and it is
  // `on delete set null` — so deleting a visitor's visit nulls the pointer on whatever referenced
  // it rather than aborting, and the restore below rewrites that column from the seed's own row.
  // That is why the purge needs no pre-pass to unlink reschedule chains, unlike the e2e teardowns.
  for (const target of PURGE_ORDER) {
    const rows = await purgeStrangers(writer, target.name, target.table, target.seededIds)
    purged.push({ table: target.name, rows })
  }

  // Crew ids on a migrated database are the MIGRATION's random uuids, not the seed's derived ones
  // (see `upsertCrews` in src/db/seed/index.ts), so every crew-bearing row the restore writes has to
  // be remapped through what the database actually holds. Deriving them instead would write a
  // dangling crew_id that the composite FK rejects.
  const crewIds = await crewIdsByName(writer)

  const restoreOrder: [string, PgTable, readonly Record<string, unknown>[]][] = [
    ['customers', customers, customerRows],
    ['properties', properties, propertyRows],
    ['visits', visits, withCrewIds(visitRows, crewIds, (row) => row.assignedCrew)],
    ['visit_crew_assists', visitCrewAssists, withCrewIds(assistRows, crewIds, (row) => row.assistingCrew)],
    ['visit_status_events', visitStatusEvents, statusEventRows],
    ['photos', photos, photoRows],
    ['equipment', equipment, equipmentRows],
    ['crew_equipment_assignments', crewEquipmentAssignments, withCrewIds(assignmentRows, crewIds, (row) => row.crew)],
    // Slice 3, parents before children — the reverse of the purge order, because a restore INSERTS and
    // an article's `category_id` FK is `restrict`.
    //
    // MISSING THESE WAS A REAL BUG, caught by reset-testing rather than by a unit test: the purge alone
    // removed a visitor's invented category but left a DEFACED ARTICLE TITLE in place. That is exactly
    // the asymmetry this two-phase reset exists for — a delete cannot repair a row the seed owns and a
    // visitor edited, and the shop binder is now one of the most editable surfaces on the demo.
    ['info_categories', infoCategories, infoCategoryRows],
    ['info_articles', infoArticles, infoArticleRows],
  ]

  for (const [name, table, rows] of restoreOrder) {
    restored.push({ table: name, rows: await upsertSeeded(writer, table, rows) })
  }

  return { purged, restored }
}

/** Delete the rows in one table whose id the seed does not own. */
async function purgeStrangers(
  writer: Writer,
  name: string,
  table: PgTable,
  seededIds: readonly string[],
): Promise<number> {
  const idColumn = (table as unknown as Record<string, unknown>).id
  if (idColumn === undefined) throw new Error(`Cannot purge ${name}: no id column.`)

  // An EMPTY seeded-id list would make `not in ()` delete the whole table. That is the one input
  // that turns this function into the thing the ticket is trying to prevent, so it is refused
  // rather than handled: an empty list means the seed row module failed to load, not that the demo
  // legitimately owns no rows.
  if (seededIds.length === 0) {
    throw new Error(`Refusing to purge ${name}: the seeded id list is empty, which would delete every row.`)
  }

  // `notInArray` wants a mutable array; the seeded id lists are readonly by design so nothing can
  // mutate the set the purge is measured against. Copying is the honest conversion.
  const deleted = await writer
    .delete(table)
    .where(notInArray(idColumn as never, [...seededIds]) as SQL)
    .returning({ id: idColumn as never })

  return deleted.length
}

async function crewIdsByName(writer: Writer): Promise<ReadonlyMap<string, string>> {
  const rows = await writer.select({ id: crews.id, name: crews.name }).from(crews)
  return new Map(rows.map((row) => [row.name, row.id]))
}

function withCrewIds<T extends { crewId?: string | null }>(
  rows: readonly T[],
  idsByName: ReadonlyMap<string, string>,
  labelOf: (row: T) => string | null | undefined,
): T[] {
  return rows.map((row) => {
    const label = labelOf(row)
    if (label === null || label === undefined) return row
    const id = idsByName.get(label)
    if (id === undefined) throw new Error(`Demo reset refers to an unknown crew: ${JSON.stringify(label)}`)
    return { ...row, crewId: id }
  })
}

/**
 * Upsert on the primary key, updating every column the row objects mention.
 *
 * `set` is built from the union of the rows' keys so a column this data does not manage is never
 * clobbered to null — the same rule, and the same reason, as the seed's own helper.
 */
async function upsertSeeded(
  writer: Writer,
  table: PgTable,
  rows: readonly Record<string, unknown>[],
): Promise<number> {
  if (rows.length === 0) return 0

  const managed = new Set<string>()
  for (const row of rows) for (const key of Object.keys(row)) managed.add(key)
  managed.delete('id')

  const columns = table as unknown as Record<string, unknown>
  const set = Object.fromEntries(
    [...managed]
      .filter((key) => key in columns)
      .map((key) => [key, sql.raw(`excluded."${(columns[key] as { name: string }).name}"`)]),
  )
  if ('updatedAt' in columns) set.updatedAt = sql`now()`

  await writer
    .insert(table)
    // Table-generic on purpose so one helper serves eight tables; the row shapes are checked at the
    // call site, which passes the seed's own InferInsertModel-typed arrays.
    .values(rows as never)
    .onConflictDoUpdate({ target: columns.id as never, set: set as never })

  return rows.length
}
