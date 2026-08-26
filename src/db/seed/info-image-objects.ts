import { eq } from 'drizzle-orm'

import { createSharpPlaceholderRenderer } from '@/adapters/storage/sharp-placeholder'
import type { PlaceholderRenderer } from '@/adapters/storage/placeholder'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import type { FileStore } from '@/adapters/storage/types'
import type { db } from '@/db/client'
import { infoArticleImages } from '@/db/schema/info'

// UPLOAD AN OBJECT FOR EVERY SEEDED INFO IMAGE ROW (TURF-041 launch-readiness item 5, TURF-049).
//
// Mirrors src/db/seed/photo-objects.ts exactly: idempotent via `exists`, objects uploaded AFTER
// rows and outside the transaction (object storage has no transaction to enlist in), and writes
// back the MEASURED `byte_size` rather than trusting the literal in ./info-image-data.ts.

/** Cache-Control on the stored object. A placeholder is immutable — it is a pure function of its
 *  caption and key — so a signed read can be cached for as long as the signature lives. */
const CACHE_CONTROL = 'public, max-age=31536000, immutable'

export type InfoImageObjectReport = {
  uploaded: number
  /** Already present, so re-running the seed did not re-render or re-upload them. */
  skipped: number
  failed: number
  /** Set when object storage is not configured, which is a supported state — not a failure. */
  storageUnconfigured: boolean
}

export type SeededInfoImageObject = {
  id: string
  storageKey: string
  /** The alt text doubles as the caption for the placeholder. */
  altText: string
}

/**
 * Whether object storage is configured at all.
 *
 * `s3ConfigFromEnv` throws on a missing variable by design, so this is checked before calling it.
 * Same predicate as `photo-objects.ts`, and deliberately NOT shared: that one falls back to the
 * in-memory fake so an upload still "works" locally, which is exactly what this must not do. A
 * fake store here would report "uploaded 2" and leave the bucket empty.
 */
export function objectStorageConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.S3_ENDPOINT !== undefined && env.S3_ENDPOINT !== ''
}

/**
 * Render and upload a placeholder for each row, skipping keys already in the bucket.
 *
 * IDEMPOTENT VIA `exists`, LIKE THE REST OF THE SEED, and via a HEAD rather than by re-uploading
 * unconditionally: a re-run is then one cheap request per image instead of 2 renders and 2 PUTs,
 * and it makes `npm run db:seed` safe to run against the demo on every deploy.
 *
 * ALSO CORRECTS `byte_size`. The row's byte size is a hand-written number in ./info-image-data.ts
 * (~80KB, chosen to look like a transcoded binder image) and the rendered JPEG will not match it.
 * Leaving the two disagreeing would put a demonstrably false number in a column the office UI is
 * entitled to display — so the actual byte count is written back. The hand-written value stays in
 * ./info-image-data.ts as the fallback for a storage-less run, where no object exists to measure.
 */
export async function uploadSeededInfoImageObjects(
  writer: Pick<typeof db, 'update'>,
  rows: readonly SeededInfoImageObject[],
  options: { fileStore?: FileStore; renderer?: PlaceholderRenderer } = {},
): Promise<InfoImageObjectReport> {
  const report: InfoImageObjectReport = {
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
      process.stderr.write(`  info image object ${row.storageKey}: ${present.error.message}\n`)
      continue
    }
    if (present.data) {
      // STILL RECONCILE THE ROW, for the same reason photo-objects.ts does: the seed's row upsert
      // rewrites `byte_size` from the literal in ./info-image-data.ts on EVERY run, so a second
      // `npm run db:seed` would restore the fabricated sizes and then take this branch — leaving
      // the objects correct and every row's size wrong, which is exactly the state the write-back
      // below exists to prevent.
      //
      // Measuring the stored object rather than re-rendering it: the renderer is deterministic, so
      // the two agree, but the object is the thing the column is supposed to describe.
      const measured = await store.get(row.storageKey)
      if (measured.ok) {
        await writer
          .update(infoArticleImages)
          .set({ byteSize: measured.data.body.byteLength })
          .where(eq(infoArticleImages.id, row.id))
      }
      report.skipped += 1
      continue
    }

    const image = await renderer.render({
      caption: row.altText,
      storageKey: row.storageKey,
      // The KEY, not the id: the key is stable across a database rebuild and the id is derived
      // from the same natural key anyway, so this keeps the colour tied to the visible thing.
      seedKey: row.storageKey,
    })
    if (!image.ok) {
      report.failed += 1
      process.stderr.write(`  info image object ${row.storageKey}: ${image.error.message}\n`)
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
      process.stderr.write(`  info image object ${row.storageKey}: ${put.error.message}\n`)
      continue
    }

    await writer
      .update(infoArticleImages)
      .set({ byteSize: image.data.bytes.byteLength, width: image.data.width, height: image.data.height })
      .where(eq(infoArticleImages.id, row.id))

    report.uploaded += 1
  }

  return report
}

/** The one-line summary the seed prints. Separate so a test can assert the storage-less run SAYS
 *  it skipped — an acceptance criterion of TURF-044, because a silent skip is what produced broken
 *  images in the first place. */
export function describeInfoImageObjectReport(report: InfoImageObjectReport): string {
  if (report.storageUnconfigured) {
    return (
      'info image objects   SKIPPED — S3_ENDPOINT is unset, so no images were uploaded. ' +
      'The image rows exist and their signed URLs will 404 until you re-run this with S3_* set.'
    )
  }
  const parts = [`${report.uploaded} uploaded`, `${report.skipped} already present`]
  if (report.failed > 0) parts.push(`${report.failed} FAILED`)
  return `info image objects   ${parts.join(', ')}`
}
