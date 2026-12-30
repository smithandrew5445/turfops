import { hashPassword } from 'better-auth/crypto'
import { inArray, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'

import { db } from '@/db/client'
import { accounts, users } from '@/db/schema/auth'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { invoices } from '@/db/schema/invoices'
import { leadEvents, leads } from '@/db/schema/leads'
import { businessSettings } from '@/db/schema/messages'
import { divisions } from '@/db/schema/divisions'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { infoArticleImages, infoArticles, infoCategories } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { quoteLines, quotes } from '@/db/schema/quotes'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'

import { credentialRows, crewRows, divisionRows, userRows } from './accounts'
import {
  assistRows,
  customerRows,
  photoRows,
  propertyRows,
  statusEventRows,
  visitRows,
} from './data'
import { assignmentRows, equipmentDailyLogRows, equipmentRows } from './equipment'
import { infoArticleRows, infoCategoryRows } from './info'
import { infoImageRows } from './info-image-data'
import { businessSettingsRows, invoiceRows } from './business'
import { leadEventRows, leadRows } from './leads'
import { quoteLineRows, quoteRows } from './quotes'
import { staleEquipmentLogIds, staleStatusEventIds, staleVisitIds } from './stale-ids'
import { describeInfoImageObjectReport, uploadSeededInfoImageObjects } from './info-image-objects'
import { describePhotoObjectReport, uploadSeededPhotoObjects } from './photo-objects'

// TURF-012 — demo seed. Run with `npm run db:seed` against an already-migrated database.
//
// IDEMPOTENT BY DETERMINISTIC PRIMARY KEY. Every row's id is a UUIDv5 derived from a stable
// natural key (see ./ids.ts, which explains why that rather than natural-key upserts), so each
// write is `insert … on conflict (id) do update set …`. Running this twice leaves exactly the
// same rows, and running it after hand-editing a seeded row restores that row.
//
// A ROW YOU ADDED BY HAND IN THE UI SURVIVES A RE-SEED. That is the safer default for a database that
// doubles as the owner's real one, and it is still true — but it is no longer true that this script
// never deletes, so the precise claim is worth spelling out.
//
// IT DELETES EXACTLY ONE THING (TURF-064): rows a PREVIOUS RUN OF THIS SCRIPT wrote under a different
// anchor date. `TODAY = businessLocalDate()`, so three of the seed's keys spell a date derived from the
// day it runs, and the upsert left every earlier day's copy behind — 93 visits where the seed defines
// 71, measured. The purge is restricted to an id list `seedId` regenerated from past anchor dates, so
// it can only ever name a row this script itself created: a hand-made row carries `gen_random_uuid()`
// (version 4) and is unreachable from any input to `seedId` (version 5). See `purgeStale` and the note
// at its call site; `stale-ids.test.ts` asserts the version nibble so the guarantee stays structural.
//
// DEMO CREDENTIALS are documented in ./accounts.ts. They are non-secret by design.

/**
 * Upsert on the primary key, updating every column present in the row objects.
 *
 * `set` is built from the first row's keys so a column this seed does not manage is never
 * clobbered to null on re-run — which is what `set: row` on a partial row object would do.
 */
async function upsert<T extends PgTable>(
  // The TRANSACTION handle, never the module-level `db`. src/db/client.ts opens the pool with
  // max: 1 outside production, so a `db.*` call issued from inside `db.transaction` waits for the
  // one connection the transaction is already holding — a self-deadlock that hangs forever with
  // no error. Passing `tx` down is the fix, and it is why this helper takes a writer argument.
  writer: Pick<typeof db, 'insert'>,
  table: T,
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
  // updated_at is not in the row objects (the column defaults it), but a re-seed that changed a
  // value and left updated_at stale would misreport when the row last moved.
  if ('updatedAt' in columns) set.updatedAt = sql`now()`

  await writer
    .insert(table)
    // Drizzle's `values` and `set` types are both per-table, and this helper is deliberately
    // table-generic so one upsert serves nine tables. The shapes ARE checked — at the call sites,
    // which pass InferInsertModel-typed arrays — so the loss of checking here is confined to a
    // function whose whole body is column plumbing.
    .values(rows as never)
    .onConflictDoUpdate({ target: columns.id as never, set: set as never })

  return rows.length
}

/**
 * Delete rows by an explicit id list — the stale-anchor purge (TURF-064).
 *
 * `inArray`, NOT `notInArray`, and that is the entire safety argument. `demo-reset.ts` deletes what is
 * NOT in a list, which is correct for a destructive reset and catastrophic if the list ever arrives
 * empty. This deletes only what IS named, so the worst case for a bad list is that nothing happens —
 * and an EMPTY list short-circuits before touching the database rather than being handed to SQL.
 *
 * The ids come from `stale-ids.ts` and are all UUIDv5 values regenerated from past anchor dates, so
 * this cannot reach a hand-created row. See the long note at the call site.
 */
async function purgeStale(
  writer: Pick<typeof db, 'delete'>,
  table: PgTable,
  ids: readonly string[],
): Promise<number> {
  if (ids.length === 0) return 0

  const idColumn = (table as unknown as Record<string, unknown>).id
  if (idColumn === undefined) throw new Error('Cannot purge a table with no id column.')

  const deleted = await writer
    .delete(table)
    // Copied because `inArray` wants a mutable array and the id lists are readonly by design.
    .where(inArray(idColumn as never, [...ids]))
    .returning({ id: idColumn as never })

  return deleted.length
}

/**
 * Delete a stale visit's children by their PARENT id (TURF-064).
 *
 * Needed because a child's own id does not necessarily drift with the anchor: the makeup visit's photo
 * is keyed `hollen-makeup-long-grass`, a literal, so `seedId` returns the same value every day while
 * the visit it references moves. An id-based purge therefore misses it, and `photos.visit_id` is
 * `on delete RESTRICT`, so the stale visit cannot be deleted while that row exists.
 *
 * Narrow for the same reason as `purgeStale`: the parent ids are all UUIDv5 values regenerated from
 * past anchor dates, so this can only ever remove a child of a row the seed itself wrote.
 */
async function purgeStaleChildren(
  writer: Pick<typeof db, 'delete'>,
  table: PgTable,
  parentColumn: string,
  parentIds: readonly string[],
): Promise<number> {
  if (parentIds.length === 0) return 0

  const column = (table as unknown as Record<string, unknown>)[parentColumn]
  if (column === undefined) throw new Error(`Cannot purge: no ${parentColumn} column.`)

  const deleted = await writer
    .delete(table)
    .where(inArray(column as never, [...parentIds]))
    .returning({ id: column as never })

  return deleted.length
}

/**
 * The crews, upserted on the NAME as well as the id — the one table that needs both.
 *
 * WHY THIS IS NOT `upsert(writer, crews, crewRows)`. Every other seeded table is idempotent purely
 * by deterministic UUIDv5 (./ids.ts explains why that rather than natural-key upserts), and that
 * works because nothing else has a natural unique key to collide on. `crews` does:
 * `crews_name_unique_ci`. And migration 0003 populates the table from the crew labels already in
 * the database, with `gen_random_uuid()` ids — it CANNOT know the seed's derived ids, since a
 * migration must run correctly on the owner's real data where those names were never seeded.
 *
 * So on a migrated database there is already a "Crew A" row wearing a random id, and an id-only
 * upsert tries to INSERT a second one and dies on the name index. Discovered by running the seed
 * against a real migrated copy rather than a fresh schema, which is the only way this shows up.
 *
 * The fix is to conflict on `lower(name)` and adopt whatever id is already there: the migration's
 * row wins, and the seed only corrects the columns it owns. `id` is deliberately NOT in the update
 * set — rewriting it would have to cascade to four referencing tables, and the id a crew already
 * has is not a thing the seed has any business changing.
 *
 * The consequence, stated because it is load-bearing for every other seed file: a crew's id on a
 * migrated database is NOT `seedId('crew', …)`. Nothing may hardcode it. `crewIdFor` is only used
 * to build the row objects below, and the visit/assist/assignment crew_ids are resolved from the
 * database in `crewIdsByName` rather than derived.
 */
async function upsertCrews(writer: { execute: typeof db.execute }): Promise<number> {
  for (const crew of crewRows) {
    // `on conflict (lower(name))` has to be raw SQL: Drizzle's `onConflictDoUpdate` target accepts
    // only columns, and the constraint that actually needs satisfying is the EXPRESSION index
    // `crews_name_unique_ci`. Values are BOUND parameters via the sql template, never interpolated
    // (docs/standards.md § parameterized queries only).
    //
    // `id` is absent from the update set on purpose: adopting the row that is already there is the
    // whole point, and rewriting a crew's id would have to cascade to four referencing tables.
    await writer.execute(sql`
      insert into ${crews} (${sql.identifier('id')}, ${sql.identifier('name')},
                            ${sql.identifier('is_active')}, ${sql.identifier('sort_order')},
                            ${sql.identifier('color_tone')})
      values (${crew.id}, ${crew.name}, ${crew.isActive ?? true}, ${crew.sortOrder ?? 0},
              ${crew.colorTone})
      on conflict (lower(${sql.identifier('name')})) do update
        set ${sql.identifier('name')} = excluded.${sql.identifier('name')},
            ${sql.identifier('is_active')} = excluded.${sql.identifier('is_active')},
            ${sql.identifier('sort_order')} = excluded.${sql.identifier('sort_order')},
            ${sql.identifier('color_tone')} = excluded.${sql.identifier('color_tone')},
            ${sql.identifier('updated_at')} = now()
    `)
  }
  return crewRows.length
}

/**
 * The crew id actually stored for each seeded crew name, read back after the upsert above.
 *
 * Necessary because the id may be the MIGRATION's random uuid rather than the seed's derived one
 * (see upsertCrews). Every crew_id the rest of the seed writes is remapped through this, so the
 * seed is correct on a freshly-migrated database and on a re-seeded one alike.
 */
async function crewIdsByName(reader: typeof db): Promise<ReadonlyMap<string, string>> {
  const rows = await reader.select({ id: crews.id, name: crews.name }).from(crews)
  return new Map(rows.map((row) => [row.name, row.id]))
}

/**
 * Point a batch of seeded rows at the crew ids the database actually holds.
 *
 * The rows arrive carrying `crewIdFor(label)`'s derived id and the label beside it; the label is
 * the reliable half, so it is what the remap keys on. A label with no crews row throws rather than
 * writing a dangling id — the composite FK would reject it anyway, but with a constraint name
 * instead of the crew that caused it.
 */
function withCrewIds<T extends { crewId?: string | null }>(
  rows: readonly T[],
  idsByName: ReadonlyMap<string, string>,
  labelOf: (row: T) => string | null | undefined,
): T[] {
  return rows.map((row) => {
    const label = labelOf(row)
    if (label === null || label === undefined) return row
    const id = idsByName.get(label)
    if (id === undefined) throw new Error(`Seed refers to an unknown crew: ${JSON.stringify(label)}`)
    return { ...row, crewId: id }
  })
}

/**
 * EXPORTED so a test can run the seed against a scratch database without executing this module's
 * top-level `db.transaction` (TURF-064).
 *
 * `demo-reset.ts` records that importing this file RUNS it, and duplicated the upsert mechanics to
 * avoid that. It also said a `seed()` export "would be a change to the file this ticket is forbidden
 * to change" — which was true of TURF-036 and is not true here, since TURF-064 modifies this file
 * anyway. So the export lands now, and it is what makes the date-roll purge testable end to end: the
 * bug is two runs accumulating, and proving it fixed needs two runs against a real table.
 *
 * The module-scope invocation at the bottom is unchanged, so `npm run db:seed` behaves exactly as
 * before.
 */
export async function seed(writer: Pick<typeof db, 'insert' | 'delete'>): Promise<void> {
  const counts: [string, number][] = []

  /**
   * FIRST: REMOVE WHAT A PREVIOUS RUN WROTE UNDER A DIFFERENT ANCHOR DATE (TURF-064).
   *
   * This is the ONE narrow exception to "the seed never deletes", and the exception is what keeps the
   * rest of that promise meaningful. `TODAY = businessLocalDate()`, so three of the seed's keys spell a
   * date derived from the day it RUNS — Marge Hollen's 21-week cadence, its rain-out, and the makeup
   * visit. Every id is a UUIDv5 of its key, so a run on the 27th writes different primary keys than a
   * run on the 26th, and the upsert leaves the 26th's rows sitting there forever.
   *
   * Measured: 93 visits where the seed defines 71. It surfaced as a Playwright strict-mode violation
   * in an unrelated spec — two rows both reading `Reason: rain, 1.4" overnight` — which reads like a
   * UI bug and is not.
   *
   * WHY THIS DOES NOT BREAK THE NON-DESTRUCTIVE PROMISE, which is load-bearing because this database
   * doubles as the owner's real one. The delete is restricted to an id list `seedId` regenerated from
   * PAST ANCHOR DATES. A row a visitor or the owner created through the UI carries
   * `gen_random_uuid()` — version 4, a different namespace — and cannot be produced by any input to
   * `seedId`. So "a row you added by hand survives a re-seed" holds by construction rather than by a
   * flag, and `stale-ids.test.ts` asserts the version nibble to keep it that way.
   *
   * CHILDREN FIRST. `visit_status_events` cascades from `visits`, so deleting the visit alone would
   * take them — but doing it explicitly means the report says how many events went rather than
   * reporting a silent side effect, and it keeps the order correct if that FK is ever tightened.
   */
  const staleVisits = staleVisitIds()

  /**
   * CHILDREN OF A STALE VISIT, BY `visit_id` RATHER THAN BY THEIR OWN ID — and this is the correction
   * that a real run taught me, not a precaution.
   *
   * `photos.visit_id` is `on delete RESTRICT` (the only one of the four FKs into `visits` that is), so
   * deleting a stale visit while its photo remains aborts the whole transaction:
   *
   *   update or delete on table "visits" violates RESTRICT setting of foreign key constraint
   *   "photos_visit_id_visits_id_fk"
   *
   * AND THE PHOTO'S OWN ID DOES NOT DRIFT. Its key is the literal `hollen-makeup-long-grass`, so
   * `seedId` returns the same value on every anchor — the row that goes stale is the VISIT it points
   * at (`visitId: hollenMakeupId`, data.ts:1699). So an id-based purge finds nothing to delete and the
   * RESTRICT still fires. Deleting by the parent's id is the only formulation that works.
   *
   * `visit_crew_assists` cascades and would be taken automatically, but it is listed for the same
   * reason as the status events: an explicit count in the report beats a silent side effect, and it
   * stays correct if that FK is ever tightened to RESTRICT.
   */
  counts.push([
    'stale photos',
    await purgeStaleChildren(writer, photos, 'visitId', staleVisits),
  ])
  counts.push([
    'stale visit_crew_assists',
    await purgeStaleChildren(writer, visitCrewAssists, 'visitId', staleVisits),
  ])
  counts.push([
    'stale visit_status_events',
    await purgeStale(writer, visitStatusEvents, staleStatusEventIds()),
  ])
  counts.push(['stale visits', await purgeStale(writer, visits, staleVisits)])
  // The odometer readings drift too — their key is the log DATE (see equipment.ts). Independent of the
  // visit graph, so order does not matter, but it belongs in the same purge pass.
  counts.push([
    'stale equipment_daily_logs',
    await purgeStale(writer, equipmentDailyLogs, staleEquipmentLogIds()),
  ])

  // Order follows the foreign keys: divisions and crews have no parents, users need crews,
  // properties need customers, visits need properties, divisions and crews, photos and assists
  // need visits.
  counts.push(['divisions', await upsert(writer, divisions, divisionRows)])
  // BEFORE users, visits, assists and assignments — all four now carry a `crew_id` FK into it
  // (TURF-031).
  counts.push(['crews', await upsertCrews(writer as typeof db)])

  // Read back the ids the database actually holds, which on a migrated database are the
  // MIGRATION's uuids and not the seed's derived ones. Everything crew-bearing below is remapped
  // through this. Read on the transaction handle for the usual reason (see `upsert`): a
  // module-level `db` call from inside `db.transaction` self-deadlocks silently on a max:1 pool.
  const crewIds = await crewIdsByName(writer as typeof db)

  counts.push([
    'users',
    await upsert(
      writer,
      users,
      withCrewIds(userRows, crewIds, (row) => row.assignedCrew),
    ),
  ])

  // Hashed at run time with Better Auth's own scrypt implementation
  // (node_modules/better-auth/dist/crypto/password.mjs → @better-auth/utils/password), so the
  // stored value is by construction whatever THIS installed version can verify. Hardcoding a
  // literal `salt:key` string would rot silently if the library changed its KDF.
  //
  // TODO(TURF-011): auth is not wired yet — src/lib/auth uses denyAllSessionProvider, so nothing
  // reads these hashes today. Verify a real sign-in against them when Better Auth is mounted.
  //
  // The column is `password`, not `password_hash`: Better Auth's `findCredentialAccount` reads
  // the Drizzle property by that name (ADR-0012). It still holds a hash.
  const accountRows = await Promise.all(
    credentialRows.map(async ({ row, password }) => ({
      ...row,
      password: await hashPassword(password),
    })),
  )
  counts.push(['accounts', await upsert(writer, accounts, accountRows)])

  counts.push(['customers', await upsert(writer, customers, customerRows)])
  counts.push(['properties', await upsert(writer, properties, propertyRows)])
  counts.push([
    'visits',
    await upsert(
      writer,
      visits,
      withCrewIds(visitRows, crewIds, (row) => row.assignedCrew),
    ),
  ])
  counts.push([
    'visit_crew_assists',
    await upsert(
      writer,
      visitCrewAssists,
      withCrewIds(assistRows, crewIds, (row) => row.assistingCrew),
    ),
  ])
  counts.push(['visit_status_events', await upsert(writer, visitStatusEvents, statusEventRows)])
  counts.push(['photos', await upsert(writer, photos, photoRows)])

  // Slice 2. Equipment needs divisions and users; the assignment history needs equipment.
  counts.push(['equipment', await upsert(writer, equipment, equipmentRows)])
  counts.push([
    'crew_equipment_assignments',
    await upsert(
      writer,
      crewEquipmentAssignments,
      withCrewIds(assignmentRows, crewIds, (row) => row.crew),
    ),
  ])
  // Slice 4 (TURF-060). AFTER equipment: the composite FK `(equipment_id, equipment_category)`
  // references `equipment (id, category)`, so the machine has to exist first. Truck 1 only, ending
  // YESTERDAY — see the long note in ./equipment.ts for why today is deliberately absent.
  counts.push([
    'equipment_daily_logs',
    await upsert(writer, equipmentDailyLogs, equipmentDailyLogRows),
  ])

  // After customers: a won lead points at the account it became.
  counts.push(['leads', await upsert(writer, leads, leadRows)])
  counts.push(['lead_events', await upsert(writer, leadEvents, leadEventRows)])
  counts.push(['quotes', await upsert(writer, quotes, quoteRows)])
  counts.push(['quote_lines', await upsert(writer, quoteLines, quoteLineRows)])
  counts.push(['invoices', await upsert(writer, invoices, invoiceRows)])
  // Only when there is none: this is the owner's own setup, and seeding again must not replace it.
  await writer.insert(businessSettings).values([...businessSettingsRows]).onConflictDoNothing()

  // Slice 3. Categories before articles (FK is `restrict`), images after articles (FK cascades).
  counts.push(['info_categories', await upsert(writer, infoCategories, infoCategoryRows)])
  counts.push(['info_articles', await upsert(writer, infoArticles, infoArticleRows)])
  counts.push(['info_article_images', await upsert(writer, infoArticleImages, infoImageRows)])

  for (const [table, count] of counts) {
    process.stdout.write(`  ${table.padEnd(20)} ${String(count).padStart(4)} rows\n`)
  }
}
