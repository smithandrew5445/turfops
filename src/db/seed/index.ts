import { hashPassword } from 'better-auth/crypto'
import { sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'

import { db } from '@/db/client'
import { accounts, users } from '@/db/schema/auth'
import { customers } from '@/db/schema/customers'
import { divisions } from '@/db/schema/divisions'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'

import { credentialRows, divisionRows, userRows } from './accounts'
import {
  assistRows,
  customerRows,
  photoRows,
  propertyRows,
  statusEventRows,
  visitRows,
} from './data'
import { assignmentRows, equipmentRows } from './equipment'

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

async function seed(writer: Pick<typeof db, 'insert'>): Promise<void> {
  const counts: [string, number][] = []

  // Order follows the foreign keys: divisions and users have no parents, properties need
  // customers, visits need both properties and divisions, photos and assists need visits.
  counts.push(['divisions', await upsert(writer, divisions, divisionRows)])
  counts.push(['users', await upsert(writer, users, userRows)])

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
  counts.push(['visits', await upsert(writer, visits, visitRows)])
  counts.push(['visit_crew_assists', await upsert(writer, visitCrewAssists, assistRows)])
  counts.push(['visit_status_events', await upsert(writer, visitStatusEvents, statusEventRows)])
  counts.push(['photos', await upsert(writer, photos, photoRows)])

  // Slice 2. Equipment needs divisions and users; the assignment history needs equipment.
  counts.push(['equipment', await upsert(writer, equipment, equipmentRows)])
  counts.push([
    'crew_equipment_assignments',
    await upsert(writer, crewEquipmentAssignments, assignmentRows),
  ])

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
