import { hashPassword } from 'better-auth/crypto'
import { sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'

import { db } from '@/db/client'
import { accounts, users } from '@/db/schema/auth'
import { crews } from '@/db/schema/crews'
import { customers } from '@/db/schema/customers'
import { divisions } from '@/db/schema/divisions'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { infoArticleImages, infoArticles, infoCategories } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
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
import { describeInfoImageObjectReport, uploadSeededInfoImageObjects } from './info-image-objects'
import { describePhotoObjectReport, uploadSeededPhotoObjects } from './photo-objects'

// TURF-012 — demo seed. Run with `npm run db:seed` against an already-migrated database.
//
// IDEMPOTENT BY DETERMINISTIC PRIMARY KEY. Every row's id is a UUIDv5 derived from a stable
// natural key (see ./ids.ts, which explains why that rather than natural-key upserts), so each
// write is `insert … on conflict (id) do update set …`. Running this twice leaves exactly the
// same rows, and running it after hand-editing a seeded row restores that row.
//
// It does NOT delete. A row you added by hand in the UI survives a re-seed; only seeded ids are
// touched. That is the safer default for a database that doubles as the owner's real one.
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

async function seed(writer: Pick<typeof db, 'insert'>): Promise<void> {
  const counts: [string, number][] = []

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

  // Slice 3. Categories before articles (FK is `restrict`), images after articles (FK cascades).
  counts.push(['info_categories', await upsert(writer, infoCategories, infoCategoryRows)])
  counts.push(['info_articles', await upsert(writer, infoArticles, infoArticleRows)])
  counts.push(['info_article_images', await upsert(writer, infoArticleImages, infoImageRows)])

  for (const [table, count] of counts) {
    process.stdout.write(`  ${table.padEnd(20)} ${String(count).padStart(4)} rows\n`)
  }
}

// No top-level await: this package has no "type": "module", so tsx transforms the file to CJS
// and a top-level await is a transform error rather than a runtime one.
//
// `visits.rescheduled_to_visit_id` points at another visit, so a partial insert would leave a
// dangling reference. One transaction means a failed seed leaves the database exactly as it was.
db.transaction(async (tx) => {
  await seed(tx)
})
  // AFTER THE COMMIT, DELIBERATELY. See src/db/seed/photo-objects.ts for the argument: object
  // storage cannot enlist in a Postgres transaction, so there is no ordering that makes the row and
  // the object atomic. The row is the record; the object is best-effort and re-runnable.
  //
  // `db` rather than `tx` here for once, and legitimately — the transaction is closed by this
  // point, so the max:1 self-deadlock that `upsert` documents cannot apply.
  .then(async () => {
    const photoReport = await uploadSeededPhotoObjects(db, photoRows.map((row) => ({
      id: row.id as string,
      storageKey: row.storageKey,
      caption: row.caption ?? null,
    })))
    process.stdout.write(`  ${describePhotoObjectReport(photoReport)}\n`)

    const infoImageReport = await uploadSeededInfoImageObjects(db, infoImageRows.map((row) => ({
      id: row.id as string,
      storageKey: row.storageKey,
      altText: row.altText,
    })))
    process.stdout.write(`  ${describeInfoImageObjectReport(infoImageReport)}\n`)

    // Non-zero on a real failure. A missing OBJECT is not cosmetic on this project: a photo that
    // does not resolve reads as lost liability evidence (CLAUDE.md § photos), so a seed that could
    // not upload must fail loudly rather than print a count nobody reads. An unconfigured bucket is
    // NOT a failure — storage-less is a supported state, and the message above says what it means.
    if (photoReport.failed > 0 || infoImageReport.failed > 0) {
      throw new Error(
        `${photoReport.failed + infoImageReport.failed} object(s) failed to upload.`)
    }
  })
  .then(() => {
    process.stdout.write('Seed complete.\n')
    // The postgres-js pool is process-global and keeps the event loop alive.
    process.exit(0)
  })
  .catch((error: unknown) => {
    // Exit non-zero so a CI step or a `&&` chain actually fails. An unhandled rejection here
    // would print a warning and exit 0 on some Node versions.
    process.stderr.write(`Seed failed: ${String(error)}\n`)
    process.exit(1)
  })
