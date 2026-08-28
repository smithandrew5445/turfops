import { db } from '@/db/client'

import { photoRows } from './data'
import { infoImageRows } from './info-image-data'
import { describeInfoImageObjectReport, uploadSeededInfoImageObjects } from './info-image-objects'
import { describePhotoObjectReport, uploadSeededPhotoObjects } from './photo-objects'
import { seed } from './index'

// THE SEED'S CLI ENTRY POINT — `npm run db:seed`.
//
// SPLIT OUT OF `index.ts` (TURF-064) so that importing the seed LOGIC does not RUN it. That coupling
// was a real cost, not a theoretical one: `demo-reset.ts` duplicated the entire upsert mechanic to
// avoid it, and TURF-064's own fix could not be tested end to end — the bug is two seed runs
// accumulating rows, and proving it fixed needs to invoke the seed twice against a scratch database.
//
// `index.ts` is now pure: it exports `seed(writer)` and does nothing on import. Everything that
// ACTS — opening a transaction, uploading objects, writing to stdout, setting an exit code — lives
// here.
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

    // THE FIELDS THAT ACTUALLY SAY WHAT WENT WRONG, printed separately.
    //
    // `String(error)` on a postgres-js error yields the ENTIRE failed statement — for the visits
    // upsert that is 1,298 bind parameters and ~40KB of text — and the one line naming the
    // violated constraint scrolls away above it. Measured 2026-08-28: diagnosing a single seed
    // failure took five attempts, every one of them defeated by the output rather than the bug.
    //
    // These are postgres-js's own properties on a `PostgresError` (severity, code, detail,
    // constraint_name, table_name, column_name). Read defensively rather than by importing the
    // class: an error thrown before the driver is reached is a plain Error and must still print.
    // ON THE `cause`, NOT ON THE ERROR ITSELF. Drizzle wraps the driver's error in its own
    // `DrizzleQueryError`, whose message is the statement text and which carries none of these
    // fields — so reading them off the top-level error finds nothing, silently. Fall back to the
    // error itself for anything thrown before Drizzle is involved.
    const wrapped = error as { cause?: unknown }
    const fields = (wrapped.cause ?? error) as Record<string, unknown>
    for (const key of ['severity', 'code', 'detail', 'constraint_name', 'table_name', 'column_name', 'hint']) {
      const value = fields[key]
      if (typeof value === 'string' && value.length > 0) {
        process.stderr.write(`  ${key}: ${value}\n`)
      }
    }
    process.exit(1)
  })
