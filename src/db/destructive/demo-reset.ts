import { type SQL, getTableColumns, inArray, isNotNull, notInArray, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'

import type { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { invoices } from '@/db/schema/invoices'
import { leadEvents, leads } from '@/db/schema/leads'
import { businessSettings } from '@/db/schema/messages'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { infoArticleImages, infoArticles, infoCategories } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { quoteLines, quotes } from '@/db/schema/quotes'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'
import { assistRows, customerRows, photoRows, propertyRows, statusEventRows, visitRows } from '@/db/seed/data'
import { assignmentRows, equipmentDailyLogRows, equipmentRows } from '@/db/seed/equipment'
import { infoArticleRows, infoCategoryRows } from '@/db/seed/info'
import { infoImageRows } from '@/db/seed/info-image-data'
import { businessSettingsRows, invoiceRows } from '@/db/seed/business'
import { leadEventRows, leadRows } from '@/db/seed/leads'
import { quoteLineRows, quoteRows } from '@/db/seed/quotes'

import { PURGE_ALL, PURGE_ORDER, type PurgeTarget } from './seeded-ids'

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

/**
 * Columns on `photos` the restore INSERTS but must never UPDATE (TURF-044).
 *
 * Named and exported so a test can assert it without a database. The reasoning is at the call site;
 * the short version is that `byte_size` in ./data.ts is a plausible-looking literal while the seed
 * writes the byte count of the object it actually uploaded, and a nightly restore of the literal
 * would replace a measured number with a fabricated one on a timer.
 */
export const PHOTO_PRESERVED_COLUMNS = ['byteSize'] as const

/** How much moved, for the operator-facing log and for the cron response body. */
export type ResetReport = {
  readonly purged: readonly { table: string; rows: number }[]
  readonly restored: readonly { table: string; rows: number }[]
}

type Writer = Pick<typeof db, 'insert' | 'delete' | 'select' | 'update'>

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
    // Before `visits`, which is the delete these photos would otherwise block.
    if (target.name === 'visits') {
      purged.push({ table: 'photos (seeded, on a visit the seed no longer has)', rows: await purgeMovedPhotos(writer) })
    }
    const rows = await purgeStrangers(writer, target.name, target.table, target.seededIds)
    purged.push({ table: target.name, rows })
  }

  // ARTICLE IMAGES ARE NOW IN PURGE_ORDER (TURF-065), where they previously were not.
  //
  // The blanket delete that used to live here was correct when written: the seed owned no images, so
  // deleting all of them cost nothing, and it was the ONLY way to remove a visitor-uploaded image on
  // a SEEDED article — that case cascades from nothing the purge removes. The code stated its own
  // exit condition: "If the seed ever DOES own images, this must become a PURGE_ORDER entry instead."
  //
  // TURF-049 seeded 2 binder images, so that condition is now met. The table is in PURGE_ORDER with
  // its seeded ids, and a visitor's image on a seeded article is correctly purged while the seed's
  // own images are kept and restored below. The blanket delete would now delete the seed's images on
  // every reset, which was the defect this ticket fixed.
  //
  // THE OBJECTS ARE NOT DELETED HERE. This function takes a database writer and no storage adapter,
  // and it stays that way. The cron route deletes unreferenced objects after this transaction commits
  // (src/db/destructive/orphaned-objects.ts, TURF-081), behind its own guards: a demo-named bucket, a
  // one-hour grace period, and a refusal to run if any seeded key has no row.

  // Crew ids on a migrated database are the MIGRATION's random uuids, not the seed's derived ones
  // (see `upsertCrews` in src/db/seed/index.ts), so every crew-bearing row the restore writes has to
  // be remapped through what the database actually holds. Deriving them instead would write a
  // dangling crew_id that the composite FK rejects.
  const crewIds = await crewIdsByName(writer)

  // Objects rather than tuples, and only because `preserve` is optional: a 4-tuple with an optional
  // last element does not survive the round trip through this project's toolchain — tsc reads it as
  // required and rejects all nine three-element entries.
  const restoreOrder: {
    name: string
    table: PgTable
    rows: readonly Record<string, unknown>[]
    /** Columns to INSERT but never UPDATE. See the `photos` entry. */
    preserve?: readonly string[]
  }[] = [
    { name: 'customers', table: customers, rows: customerRows },
    { name: 'properties', table: properties, rows: propertyRows },
    // After customers: a won lead points at the account it became.
    { name: 'leads', table: leads, rows: leadRows },
    { name: 'lead_events', table: leadEvents, rows: leadEventRows },
    { name: 'quotes', table: quotes, rows: quoteRows },
    { name: 'quote_lines', table: quoteLines, rows: quoteLineRows },
    { name: 'invoices', table: invoices, rows: invoiceRows },
    { name: 'business_settings', table: businessSettings, rows: businessSettingsRows },
    { name: 'visits', table: visits, rows: withCrewIds(visitRows, crewIds, (row) => row.assignedCrew) },
    {
      name: 'visit_crew_assists',
      table: visitCrewAssists,
      rows: withCrewIds(assistRows, crewIds, (row) => row.assistingCrew),
    },
    { name: 'visit_status_events', table: visitStatusEvents, rows: statusEventRows },
    // `byte_size` IS DEDUCTED FROM THE RESTORE'S UPDATE SET (TURF-044). The seed uploads a rendered
    // placeholder object and writes back the byte count it actually stored, because the value in
    // ./data.ts is a hand-written ~240KB chosen to look like a transcoded phone photo. This reset
    // runs nightly on the deployment and does NOT upload anything, so restoring the literal would
    // overwrite a measured number with a fabricated one every night — putting a demonstrably false
    // size in a column the office UI may display, and un-fixing the ticket on a timer.
    //
    // A row this reset has to INSERT (a visitor somehow deleted a seeded photo) still lands with the
    // literal, which is the honest limit of a path that cannot reach object storage: the object is
    // already in the bucket, so the URL resolves and only the size is approximate. Re-running
    // `npm run db:seed` corrects it.
    { name: 'photos', table: photos, rows: photoRows, preserve: PHOTO_PRESERVED_COLUMNS },
    { name: 'equipment', table: equipment, rows: equipmentRows },
    {
      name: 'crew_equipment_assignments',
      table: crewEquipmentAssignments,
      rows: withCrewIds(assignmentRows, crewIds, (row) => row.crew),
    },
    // Slice 3, parents before children — the reverse of the purge order, because a restore INSERTS and
    // an article's `category_id` FK is `restrict`.
    //
    // MISSING THESE WAS A REAL BUG, caught by reset-testing rather than by a unit test: the purge alone
    // removed a visitor's invented category but left a DEFACED ARTICLE TITLE in place. That is exactly
    // the asymmetry this two-phase reset exists for — a delete cannot repair a row the seed owns and a
    // visitor edited, and the shop binder is now one of the most editable surfaces on the demo.
    { name: 'info_categories', table: infoCategories, rows: infoCategoryRows },
    { name: 'info_articles', table: infoArticles, rows: infoArticleRows },
    // TURF-049 seeded 2 images onto "Stringing the weed eater". They are now in PURGE_ORDER with their
    // seeded ids, so a visitor's image on a seeded article is correctly deleted while the seed's own
    // images are kept. The restore puts them back if they were defaced (alt text overwritten, sort
    // order changed) or somehow deleted outright.
    { name: 'info_article_images', table: infoArticleImages, rows: infoImageRows },

    /**
     * Slice 4 (TURF-060). AFTER `equipment`, because the composite FK
     * `(equipment_id, equipment_category) → equipment (id, category)` needs the machine to exist.
     *
     * PURGEABLE WITHOUT BEING RESTORABLE WAS THE BUG THIS CLOSES, and it is the same shape as the
     * images one directly above: `seeded-ids.ts` lists this table in `PURGE_ORDER`, so a reset removes
     * a stranger's reading correctly — but with no entry here, a seeded reading that a visitor edited
     * or deleted stayed edited or deleted forever. On a table whose entire purpose is being a tax
     * record, "the demo silently lost five days of mileage and never got them back" is the worst
     * version of that.
     *
     * Found by checking this list against `PURGE_ORDER` after fixing the images, rather than by
     * hitting it: the two lists have to agree, and nothing enforces that they do.
     */
    { name: 'equipment_daily_logs', table: equipmentDailyLogs, rows: equipmentDailyLogRows },
  ]

  for (const { name, table, rows, preserve } of restoreOrder) {
    restored.push({ table: name, rows: await upsertSeeded(writer, table, rows, preserve) })
  }

  // Crews are not upserted, because their ids are the database's own (above). The one column a visitor
  // can write on them is "the roster is still right", which must not outlive the roster it was about:
  // the purge removes every person a visitor added.
  const unconfirmed = await writer
    .update(crews)
    .set({ rosterConfirmedOn: null })
    .where(isNotNull(crews.rosterConfirmedOn))
    .returning({ id: crews.id })
  restored.push({ table: 'crews (roster confirmation)', rows: unconfirmed.length })

  return { purged, restored }
}

/** Delete the rows in one table whose id the seed does not own. */
async function purgeStrangers(
  writer: Writer,
  name: string,
  table: PgTable,
  seededIds: PurgeTarget['seededIds'],
): Promise<number> {
  const idColumn = (table as unknown as Record<string, unknown>).id
  if (idColumn === undefined) throw new Error(`Cannot purge ${name}: no id column.`)

  const deleted = await writer
    .delete(table)
    .where(strangerRows(name, idColumn, seededIds))
    .returning({ id: idColumn as never })

  return deleted.length
}

/** The `where` that selects a visitor's rows. `undefined` is every row, and only `PURGE_ALL` earns it. */
export function strangerRows(
  name: string,
  idColumn: unknown,
  seededIds: PurgeTarget['seededIds'],
): SQL | undefined {
  if (seededIds === PURGE_ALL) return undefined

  // An EMPTY seeded-id list would make `not in ()` delete the whole table. That is the one input
  // that turns this function into the thing the ticket is trying to prevent, so it is refused
  // rather than handled: an empty list means the seed row module failed to load. A table the demo
  // legitimately owns no rows of says so with `PURGE_ALL`.
  if (seededIds.length === 0) {
    throw new Error(`Refusing to purge ${name}: the seeded id list is empty, which would delete every row.`)
  }

  // `notInArray` wants a mutable array; the seeded id lists are readonly by design so nothing can
  // mutate the set the purge is measured against. Copying is the honest conversion.
  return notInArray(idColumn as never, [...seededIds]) as SQL
}

/**
 * Ids of seeded photos the database holds on a different visit from the one the seed puts them on.
 *
 * WHY A SEEDED PHOTO CAN BE ON THE WRONG VISIT (TURF-080). Some seeded visits take their key, and so
 * their id, from a date derived from today: the Hollen make-up visit is `hollen-mow-makeup-<date>`.
 * The photo on it has a fixed key. So as the clock moves, the photo row in the database still
 * points at the make-up visit of the day it was last written, a visit the seed no longer owns. The
 * purge keeps the photo (its id is seeded) and then deletes that visit, which
 * `photos_visit_id_visits_id_fk` (`on delete restrict`) refuses. The whole reset rolled back on
 * every run once the date moved. Production had been in that state since about 2026-08-31.
 */
export function seededPhotosOnMovedVisits(
  held: readonly { id: string; visitId: string }[],
  seeded: readonly { id: string; visitId: string }[],
): string[] {
  const seededVisitOf = new Map(seeded.map((row) => [row.id, row.visitId]))
  return held
    .filter((row) => {
      const visitId = seededVisitOf.get(row.id)
      return visitId !== undefined && visitId !== row.visitId
    })
    .map((row) => row.id)
}

/**
 * Delete the seeded photos sitting on a visit the seed has moved them off. The restore below inserts
 * them again on the right visit, and the route's object upload measures `byte_size` again, so
 * nothing is lost. Updating them in place is not possible here: the visit they belong on may not
 * exist until the restore writes it.
 */
async function purgeMovedPhotos(writer: Writer): Promise<number> {
  const held = await writer.select({ id: photos.id, visitId: photos.visitId }).from(photos)
  const seeded = photoRows.map((row) => ({ id: row.id as string, visitId: row.visitId as string }))
  const moved = seededPhotosOnMovedVisits(held, seeded)
  if (moved.length === 0) return 0
  const deleted = await writer.delete(photos).where(inArray(photos.id, moved)).returning({ id: photos.id })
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
 * The columns a restore writes back over a seeded row: every column except `id`, `created_at` and the
 * preserved ones.
 *
 * EVERY column, not only the ones the seed mentions, and this is where the reset and the seed must
 * differ (TURF-087). The seed runs against a database that may be the owner's real one, so it leaves
 * alone what it does not manage. The reset only ever runs against the demo, where a column the seed
 * does not mention is a column whose visitor edits would otherwise last forever: a reordered route
 * (`visits.display_sequence`) stayed reordered through every nightly run.
 *
 * `excluded` holds the column's default, or null, when the seed row leaves it out, which is exactly
 * the state a fresh seed produces.
 */
export function restoredColumns(table: PgTable, preserve: readonly string[] = []): string[] {
  const kept = new Set(['id', 'createdAt', ...preserve])
  return Object.keys(getTableColumns(table)).filter((key) => !kept.has(key))
}

/** Upsert the seed's rows on the primary key, putting back every column in `restoredColumns`. */
async function upsertSeeded(
  writer: Writer,
  table: PgTable,
  rows: readonly Record<string, unknown>[],
  /** Columns to INSERT but never UPDATE — a value the seed writes from something this path cannot
   *  see. `photos.byte_size` is the only one; see the call site. */
  preserve: readonly string[] = [],
): Promise<number> {
  if (rows.length === 0) return 0

  const columns = getTableColumns(table)
  const set = Object.fromEntries(
    restoredColumns(table, preserve).map((key) => [
      key,
      sql.raw(`excluded."${(columns[key] as { name: string }).name}"`),
    ]),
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
