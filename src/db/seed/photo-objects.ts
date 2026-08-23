import { eq } from 'drizzle-orm'

import { createSharpPlaceholderRenderer } from '@/adapters/storage/sharp-placeholder'
import type { PlaceholderRenderer } from '@/adapters/storage/placeholder'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import type { FileStore } from '@/adapters/storage/types'
import type { db } from '@/db/client'
import { photos } from '@/db/schema/photos'

// UPLOAD AN OBJECT FOR EVERY SEEDED PHOTO ROW (TURF-044).
//
// THE BUG THIS CLOSES. The seed wrote 14 rows into `photos`, each with a `storage_key`, and never
// uploaded any bytes. The deployed demo rendered 16 correctly signed R2 URLs that all returned
// `NoSuchKey`. Worth keeping the diagnosis: `NoSuchKey` rather than `SignatureDoesNotMatch` proved
// SigV4 signing, the credentials, the endpoint and the bucket were all already correct — the only
// thing missing was the object.
//
// WHY IT RUNS AFTER THE ROWS, IN A SEPARATE STEP, AND OUTSIDE THE TRANSACTION.
// Object storage has no transaction to enlist in. There is no ordering that makes a row and an
// object atomic, so the question is only which failure is preferable, and the answer is not close:
//   - Rows first, then objects: a failure leaves a row whose object 404s — the state we have been
//     in for weeks, which the read path already handles by rendering no URL (`derivePhotos`).
//   - Objects first, then rows: a failure leaves an orphaned object nothing references, which
//     nothing in this system will ever clean up.
// So the row is the record and the object is best-effort, which is also the right shape for the
// real upload path's eventual retry queue.

/** Cache-Control on the stored object. A placeholder is immutable — it is a pure function of its
 *  caption and key — so a signed read can be cached for as long as the signature lives. */
const CACHE_CONTROL = 'public, max-age=31536000, immutable'

export type PhotoObjectReport = {
  uploaded: number
  /** Already present, so re-running the seed did not re-render or re-upload them. */
  skipped: number
  failed: number
  /** Set when object storage is not configured, which is a supported state — not a failure. */
  storageUnconfigured: boolean
}

export type SeededPhotoObject = {
  id: string
  storageKey: string
  caption: string | null
}

/**
 * Whether object storage is configured at all.
 *
 * `s3ConfigFromEnv` throws on a missing variable by design, so this is checked before calling it.
 * The same predicate as `resolveFileStore` in src/app/api/photos/route.ts, and deliberately NOT
 * shared with it: that one falls back to the in-memory fake so an upload still "works" locally,
 * which is exactly what this must not do. A fake store here would report "uploaded 14" and leave
 * the bucket empty — the seed telling us the bug is fixed while it is not.
 */
export function objectStorageConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.S3_ENDPOINT !== undefined && env.S3_ENDPOINT !== ''
}

/**
 * Render and upload a placeholder for each row, skipping keys already in the bucket.
 *
 * IDEMPOTENT VIA `exists`, LIKE THE REST OF THE SEED, and via a HEAD rather than by re-uploading
 * unconditionally: a re-run is then one cheap request per photo instead of 14 renders and 14 PUTs,
 * and it makes `npm run db:seed` safe to run against the demo on every deploy.
 *
 * ALSO CORRECTS `byte_size`. The row's byte size is a hand-written number in ./data.ts (~240KB,
 * chosen to look like a transcoded phone photo) and the rendered JPEG will not match it. Leaving
 * the two disagreeing would put a demonstrably false number in a column the office UI is entitled
 * to display — so the actual byte count is written back. The hand-written value stays in ./data.ts
 * as the fallback for a storage-less run, where no object exists to measure.
 */
export async function uploadSeededPhotoObjects(
  writer: Pick<typeof db, 'update'>,
  rows: readonly SeededPhotoObject[],
  options: { fileStore?: FileStore; renderer?: PlaceholderRenderer } = {},
): Promise<PhotoObjectReport> {
  const report: PhotoObjectReport = {
    uploaded: 0,
    skipped: 0,
    failed: 0,
    storageUnconfigured: false,
  }

  if (options.fileStore === undefined && !objectStorageConfigured()) {
    report.storageUnconfigured = true
    return report
  }

  const store = options.fileStore ?? createS3FileStore(s3ConfigFromEnv())
  const renderer = options.renderer ?? createSharpPlaceholderRenderer()

  for (const row of rows) {
    const present = await store.exists(row.storageKey)
    // An `exists` that FAILED is not an `exists` that returned false. Treating an unavailable
    // bucket as "absent" would push straight on to a PUT that fails for the same reason, turning
    // one error into two and reporting the wrong one.
    if (!present.ok) {
      report.failed += 1
      process.stderr.write(`  photo object ${row.storageKey}: ${present.error.message}\n`)
      continue
    }
    if (present.data) {
      // STILL RECONCILE THE ROW, and skipping this was a real bug caught by verifying the deployment
      // rather than by any test. The seed's row upsert rewrites `byte_size` from the literal in
      // ./data.ts on EVERY run, so a second `npm run db:seed` restored all fourteen fabricated sizes
      // and then took this branch — leaving the objects correct and every row's size wrong, which is
      // the exact state the write-back below exists to prevent. Verified against the real bucket:
      // the object was 78394 bytes and the row claimed 233190.
      //
      // Measuring the stored object rather than re-rendering it: the renderer is deterministic, so
      // the two agree, but the object is the thing the column is supposed to describe.
      const measured = await store.get(row.storageKey)
      if (measured.ok) {
        await writer
          .update(photos)
          .set({ byteSize: measured.data.body.byteLength })
          .where(eq(photos.id, row.id))
      }
      report.skipped += 1
      continue
    }

    const image = await renderer.render({
      caption: row.caption ?? 'Seeded service photo',
      storageKey: row.storageKey,
      // The KEY, not the id: the key is stable across a database rebuild and the id is derived
      // from the same natural key anyway, so this keeps the colour tied to the visible thing.
      seedKey: row.storageKey,
    })
    if (!image.ok) {
      report.failed += 1
      process.stderr.write(`  photo object ${row.storageKey}: ${image.error.message}\n`)
      continue
    }

    const put = await store.put({
      key: row.storageKey,
      body: image.data.bytes,
      contentType: image.data.contentType,
      cacheControl: CACHE_CONTROL,
    })
    if (!put.ok) {
      report.failed += 1
      process.stderr.write(`  photo object ${row.storageKey}: ${put.error.message}\n`)
      continue
    }

    await writer
      .update(photos)
      .set({ byteSize: image.data.bytes.byteLength })
      .where(eq(photos.id, row.id))

    report.uploaded += 1
  }

  return report
}

/** The one-line summary the seed prints. Separate so a test can assert the storage-less run SAYS
 *  it skipped — an acceptance criterion of TURF-044, because a silent skip is what produced 16
 *  broken images in the first place. */
export function describePhotoObjectReport(report: PhotoObjectReport): string {
  if (report.storageUnconfigured) {
    return (
      'photo objects        SKIPPED — S3_ENDPOINT is unset, so no images were uploaded. ' +
      'The photo rows exist and their signed URLs will 404 until you re-run this with S3_* set.'
    )
  }
  const parts = [`${report.uploaded} uploaded`, `${report.skipped} already present`]
  if (report.failed > 0) parts.push(`${report.failed} FAILED`)
  return `photo objects        ${parts.join(', ')}`
}
