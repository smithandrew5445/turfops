import { db } from '@/db/client'

import { assertDisposableDatabase } from './allowed-database'
import { resetDemoDatabase } from './demo-reset'

// `npm run db:reset-demo` — THE DESTRUCTIVE SCRIPT. It deletes rows. Read
// src/db/destructive/demo-reset.ts before running it, and note that it refuses to run against the
// business database by design (src/db/destructive/allowed-database.ts).
//
// Deliberately NOT named `db:seed`, `db:refresh` or anything a tired operator could mistake for the
// idempotent seed. TURF-036's requirement is that the destructive path is unmistakable.

// FIRST STATEMENT, BEFORE THE POOL IS EVEN TOUCHED. `db` is a lazy Proxy (src/db/client.ts), so
// asserting here means a refused run opens no connection at all — there is no window in which this
// process is connected to a database it is not allowed to modify.
const target = assertDisposableDatabase(process.env.DATABASE_URL)

process.stdout.write(`Resetting demo database "${target}" — this DELETES non-seeded rows.\n`)

// One transaction: a purge that committed without its restore would leave the demo emptier than
// either state. No top-level await — tsx transforms this to CJS (same constraint as the seed).
db.transaction(async (tx) => resetDemoDatabase(tx))
  .then((report) => {
    let purgedTotal = 0
    for (const { table, rows } of report.purged) {
      purgedTotal += rows
      if (rows > 0) process.stdout.write(`  purged   ${table.padEnd(28)} ${String(rows).padStart(4)} rows\n`)
    }
    for (const { table, rows } of report.restored) {
      process.stdout.write(`  restored ${table.padEnd(28)} ${String(rows).padStart(4)} rows\n`)
    }
    process.stdout.write(`Reset complete. ${purgedTotal} non-seeded row(s) removed.\n`)
    // The postgres-js pool is process-global and keeps the event loop alive.
    process.exit(0)
  })
  .catch((error: unknown) => {
    // Non-zero so a cron wrapper or a `&&` chain actually fails.
    process.stderr.write(`Demo reset failed: ${String(error)}\n`)
    process.exit(1)
  })
