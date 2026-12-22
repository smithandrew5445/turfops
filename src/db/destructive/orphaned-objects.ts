import type { FileStore, ListedObject, ObjectLister } from '@/adapters/storage/types'
import type { db } from '@/db/client'
import { infoArticleImages } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'

// DELETE THE DEMO'S UNREFERENCED OBJECTS (TURF-081).
//
// THE GAP THIS CLOSES. The nightly reset deletes a visitor's photo ROWS but not the bytes, so every
// image a stranger uploaded to the public demo stayed in the bucket forever, unreferenced. The
// privacy page says demo uploads last until the nightly reset, so the bucket was keeping what the
// page says is gone, and keeping images from people the owner knows nothing about.
//
// WHAT COUNTS AS AN ORPHAN. An object under one of the app's two key prefixes (`visits/`, `info/`)
// that no `photos` or `info_article_images` row references, AND that is older than the grace period.
//
// THE GRACE PERIOD. An upload writes the object before its row commits. A sweep in that window would
// see an object with no row and delete a photo that is about to exist. An hour is far longer than
// that window, and an orphan only has to wait for the next night.
//
// THE GUARDS, because this deletes bytes nobody can bring back:
//   1. The caller asserts the database is disposable, as for the rest of the reset.
//   2. The bucket's name must contain `demo` (`isDemoBucket`). Rows from THIS database say nothing
//      about a bucket another deployment shares, and the owner's business photos must never be
//      judged by the demo's rows.
//   3. Every seeded storage key must be in the referenced set. If one is missing, the reference query
//      returned less than it should have, and the sweep refuses rather than trusting it.
//   4. Only the two prefixes are listed. Anything else in the bucket is never looked at.

export const SWEPT_PREFIXES = ['visits/', 'info/'] as const

/** One hour. See "THE GRACE PERIOD" above. */
export const ORPHAN_GRACE_MS = 60 * 60 * 1000

export type OrphanSweepReport = {
  listed: number
  deleted: number
  /** Unreferenced, but younger than the grace period. Next night's sweep deletes them. */
  tooRecent: number
  failed: number
  /** Set when the sweep did not run, with the reason. Not a failure on its own. */
  skipped: string | null
}

/** Guard 2. A demo bucket says so in its name; the deployed one is `turfops-demo-photos`. */
export function isDemoBucket(bucket: string | undefined): boolean {
  return bucket !== undefined && /demo/i.test(bucket)
}

/**
 * Which listed objects to delete. Pure, so the rule is testable without a bucket or a database.
 *
 * Throws (guard 3) if a seeded key is not among the referenced keys.
 */
export function orphanedKeys(input: {
  listed: readonly ListedObject[]
  referenced: ReadonlySet<string>
  seededKeys: readonly string[]
  now: Date
  graceMs?: number
}): { orphaned: string[]; tooRecent: number } {
  const missing = input.seededKeys.filter((key) => !input.referenced.has(key))
  if (missing.length > 0) {
    throw new Error(
      `Refusing to sweep: ${missing.length} seeded storage key(s) have no row, starting ${missing[0]}. ` +
        'The reference query looks incomplete, and trusting it could delete live objects.',
    )
  }

  const cutoff = input.now.getTime() - (input.graceMs ?? ORPHAN_GRACE_MS)
  const orphaned: string[] = []
  let tooRecent = 0
  for (const object of input.listed) {
    if (input.referenced.has(object.key)) continue
    if (!SWEPT_PREFIXES.some((prefix) => object.key.startsWith(prefix))) continue
    if (object.lastModified.getTime() > cutoff) {
      tooRecent += 1
      continue
    }
    orphaned.push(object.key)
  }
  return { orphaned, tooRecent }
}

/**
 * List both prefixes, work out the orphans, and delete them.
 *
 * Runs after the reset transaction commits and after the seeded objects are uploaded, so the rows it
 * reads are the ones the demo keeps.
 */
export async function sweepOrphanedObjects(
  reader: Pick<typeof db, 'select'>,
  store: Pick<FileStore, 'delete'> & ObjectLister,
  input: { bucket: string | undefined; seededKeys: readonly string[]; now?: Date },
): Promise<OrphanSweepReport> {
  const report: OrphanSweepReport = { listed: 0, deleted: 0, tooRecent: 0, failed: 0, skipped: null }

  if (!isDemoBucket(input.bucket)) {
    report.skipped = 'the bucket name does not contain "demo", so its objects are not the demo’s to delete'
    return report
  }

  const listed: ListedObject[] = []
  for (const prefix of SWEPT_PREFIXES) {
    const page = await store.list(prefix)
    if (!page.ok) {
      // A partial listing is safe (it can only delete less) but a failed one is reported, not hidden.
      report.failed += 1
      continue
    }
    listed.push(...page.data)
  }
  report.listed = listed.length

  const photoKeys = await reader.select({ key: photos.storageKey }).from(photos)
  const imageKeys = await reader.select({ key: infoArticleImages.storageKey }).from(infoArticleImages)
  const referenced = new Set([...photoKeys, ...imageKeys].map((row) => row.key))

  const { orphaned, tooRecent } = orphanedKeys({
    listed,
    referenced,
    seededKeys: input.seededKeys,
    now: input.now ?? new Date(),
  })
  report.tooRecent = tooRecent

  for (const key of orphaned) {
    const deleted = await store.delete(key)
    if (deleted.ok) report.deleted += 1
    else report.failed += 1
  }
  return report
}
