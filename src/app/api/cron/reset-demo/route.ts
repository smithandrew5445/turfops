import { assertDisposableDatabase } from '@/db/destructive/allowed-database'
import { resetDemoDatabase } from '@/db/destructive/demo-reset'
import { db } from '@/db/client'
import { pruneExpiredSessions } from '@/db/maintenance/prune-sessions'
import { pruneExpiredRateLimits } from '@/db/maintenance/prune-rate-limits'
import { withStorageRetry } from '@/adapters/storage/retry'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import { type OrphanSweepReport, sweepOrphanedObjects } from '@/db/destructive/orphaned-objects'
import { photoRows } from '@/db/seed/data'
import { infoImageRows } from '@/db/seed/info-image-data'
import { uploadSeededInfoImageObjects } from '@/db/seed/info-image-objects'
import { objectStorageConfigured, uploadSeededPhotoObjects } from '@/db/seed/photo-objects'

// THE SCHEDULED DEMO RESET (TURF-036). An authenticated route handler, not a platform primitive —
// portability budget rule 3, so the same endpoint works behind Vercel Cron in phase 1 and behind
// `curl` in a crontab on the VPS in phase 2.
//
// Three things happen here, and only one of them is destructive in the ticket's sense:
//   1. the demo reset, which deletes visitor rows and is refused unless the database is disposable;
//   2. uploading any seeded photo or info image whose object is missing (TURF-079);
//   3. deleting objects no row references, so a visitor's upload does not outlive its row (TURF-081);
//   4. expired-session pruning, which is safe and wanted everywhere (see its own module).
//
// WHY THE RESET UPLOADS OBJECTS (TURF-079). The seed is clock-derived, so the rows the reset restores
// change from day to day, and some carry storage keys no earlier run produced. Before this, objects
// were uploaded only by a hand-run `npm run db:seed`, so the deployed demo showed signed URLs that
// returned `NoSuchKey`. Same order as the seed and for the same reason: after the commit, because
// object storage cannot join the transaction. The upload skips keys already present, so a normal
// night is one HEAD and one GET per object.
//
// AUTHORIZED BY A SHARED SECRET, NOT BY A SESSION. There is no user here — a scheduler has no
// session cookie — so `requirePermission` has nothing to check. `CRON_SECRET` is compared in
// constant time, and a missing or placeholder secret FAILS CLOSED rather than defaulting to open.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PLACEHOLDER_SECRET = 'replace-me-with-a-generated-secret'

/**
 * Constant-time comparison. A `===` on a secret leaks its length and its matching prefix through
 * timing; the cost of doing it properly is one allocation.
 */
function matchesSecret(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false
  let difference = 0
  for (let index = 0; index < provided.length; index += 1) {
    difference |= provided.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return difference === 0
}

function isAuthorized(request: Request): boolean {
  const expected = process.env.CRON_SECRET
  // Unset or still the placeholder means the endpoint is not configured, and an unconfigured
  // destructive endpoint must be unreachable rather than unprotected.
  if (expected === undefined || expected === '' || expected === PLACEHOLDER_SECRET) return false

  const header = request.headers.get('authorization')
  if (header === null || !header.startsWith('Bearer ')) return false

  return matchesSecret(header.slice('Bearer '.length), expected)
}

async function handle(request: Request): Promise<Response> {
  // BEFORE the database is touched: `db` is a lazy Proxy, so an unauthorized call opens no
  // connection. It also returns 404 rather than 401 — an unauthenticated caller learns nothing
  // about whether a reset endpoint exists on this deployment.
  if (!isAuthorized(request)) {
    return Response.json({ error: 'Not found.' }, { status: 404 })
  }

  // The allow-list, asserted here and not inside `resetDemoDatabase` (which receives a writer and
  // cannot see the connection string). Throwing reaches the catch below and becomes a 500 with the
  // reason, which is the correct outcome: a demo reset endpoint deployed against the business
  // database must fail loudly on every scheduled run until someone fixes the configuration.
  let target: string
  try {
    target = assertDisposableDatabase(process.env.DATABASE_URL)
  } catch (error: unknown) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }

  const report = await db.transaction(async (tx) => resetDemoDatabase(tx))

  // One store for the uploads and the sweep, retrying a call that fails as unavailable. A single R2
  // 500 on one HEAD failed a whole run on 2026-12-21. Undefined when storage is not configured, which
  // the upload functions report as a supported state.
  const fileStore = objectStorageConfigured() ? withStorageRetry(createS3FileStore(s3ConfigFromEnv())) : undefined

  const photoObjects = await uploadSeededPhotoObjects(db, photoRows.map((row) => ({
    id: row.id as string,
    storageKey: row.storageKey,
    caption: row.caption ?? null,
  })), { fileStore })
  const infoImageObjects = await uploadSeededInfoImageObjects(db, infoImageRows.map((row) => ({
    id: row.id as string,
    storageKey: row.storageKey,
    altText: row.altText,
  })), { fileStore })

  // After the uploads, so the seeded objects exist and their rows are the ones the sweep keeps.
  const orphanedObjects: OrphanSweepReport = fileStore !== undefined
    ? await sweepOrphanedObjects(db, fileStore, {
        bucket: process.env.S3_BUCKET,
        seededKeys: [...photoRows.map((row) => row.storageKey), ...infoImageRows.map((row) => row.storageKey)],
      })
    : { listed: 0, deleted: 0, tooRecent: 0, failed: 0, skipped: 'object storage is not configured' }

  const prunedSessions = await pruneExpiredSessions(db)
  const prunedRateLimits = await pruneExpiredRateLimits(db)

  // A failed upload makes the run fail. The rows are already reset, which is fine. A photo that
  // does not resolve reads as lost liability evidence, so a scheduler showing green would hide it.
  const failedObjects = photoObjects.failed + infoImageObjects.failed + orphanedObjects.failed
  return Response.json({
    database: target,
    purged: report.purged.filter(({ rows }) => rows > 0),
    restoredTables: report.restored.length,
    photoObjects,
    infoImageObjects,
    orphanedObjects,
    prunedSessions,
    prunedRateLimits,
  }, { status: failedObjects > 0 ? 500 : 200 })
}

// BOTH METHODS, ONE HANDLER, ONE SECRET. Vercel Cron only ever sends GET, so exporting POST alone
// answered every scheduled run with a 405 while hand-made POST runs worked and hid it. POST stays
// for `curl -X POST` from a crontab in phase 2. A GET that deletes rows is safe here because a
// browser prefetch or a crawler cannot send the Authorization header, and without it this is a 404.
export const GET = handle
export const POST = handle
