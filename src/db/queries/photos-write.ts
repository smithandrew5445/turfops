import 'server-only'

import { and, count, eq, gte, isNull, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { photos } from '@/db/schema/photos'
import { visits } from '@/db/schema/visits'
import { err, ok, type Result } from '@/lib/result'
import type { ScopedViewer } from './viewer'

// THE WRITE SIDE OF `photos` — the half that has never existed. Until now this table had 14
// seeded rows and a read path, and no code anywhere could create a fifteenth.
//
// Everything here takes a `ScopedViewer`, never a session (src/db/queries/viewer.ts): the guard
// runs once in the caller and the resolved answer is passed down, so a query cannot make its own
// authorization optional.

/** What a successful upload returns. Deliberately not the row — a photo row's `storage_key` is
 *  an internal identifier and there is no reason for it to reach a client, which reads photos
 *  through a presigned URL. */
export type WrittenPhoto = {
  id: string
  visitId: string
  byteSize: number
  contentType: string
  takenAt: Date | null
  moderationStatus: 'approved' | 'pending' | 'rejected'
}

export const PHOTO_WRITE_ERROR_CODES = {
  /** The visit does not exist, is soft-deleted, or is not one this viewer may attach to. All
   *  three return this one code with one message — see `assertVisitWritable`. */
  visitNotFound: 'PHOTO_VISIT_NOT_FOUND',
  insertFailed: 'PHOTO_INSERT_FAILED',
  /** The visit is at its photo ceiling (TURF-051). A cost control, not a validation failure — the
   *  photo is fine, there is just nowhere to put it. */
  tooManyPhotos: 'PHOTO_TOO_MANY',
} as const

const VISIT_NOT_FOUND = {
  code: PHOTO_WRITE_ERROR_CODES.visitNotFound,
  // ONE MESSAGE FOR THREE DISTINCT CAUSES, matching MACHINE_NOT_FOUND in crew-assignments.ts.
  // A distinguishable "that visit exists but is not yours" would let a crew tablet enumerate
  // visit ids and learn which are real — which is the same leak § 4.7 closes on the read side.
  message: 'That visit could not be found.',
} as const

/**
 * May this viewer attach a photo to this visit?
 *
 * THIS IS THE CONTROL THAT MAKES § 4.7 TRUE FOR WRITES, and it is not the same check as the
 * permission. `photo:write` says "this role may upload photos"; it says nothing about WHICH
 * visit. Both office and crew hold `photo:write`, so without this a crew tablet could POST a
 * photo onto any visit id it guessed — another crew's stop, or a visit from last March — and the
 * photo would appear in that property's evidence thread attributed to the wrong job. For a table
 * whose entire purpose is liability documentation, attaching evidence to the wrong visit is a
 * worse outcome than rejecting the upload.
 *
 * The crew branch mirrors `getRouteForDate`'s scope filter exactly, including resolving the
 * session's crew LABEL through `crews.name` to an id rather than comparing two copies of a
 * string (TURF-031: that comparison is what gave a renamed crew an empty day). It is duplicated
 * rather than shared because that function returns route stops for a whole date and this needs a
 * single-row existence check — sharing it would mean building a route to authorize one insert.
 */
async function findWritableVisit(
  visitId: string,
  viewer: ScopedViewer,
): Promise<{ id: string } | null> {
  // A crew with no resolved crew or local date arrives as `none`. Nothing is writable, which is
  // the correct direction to fail — the alternative is a tablet with an unresolvable identity
  // writing evidence onto arbitrary visits.
  if (viewer.scope.kind === 'none') return null

  const conditions = [eq(visits.id, visitId), isNull(visits.deletedAt)]

  if (viewer.scope.kind === 'assigned_today') {
    conditions.push(
      eq(visits.scheduledDate, viewer.scope.localDate),
      eq(
        visits.crewId,
        db
          .select({ id: crews.id })
          .from(crews)
          .where(eq(sql`lower(${crews.name})`, viewer.scope.assignedCrew.trim().toLowerCase()))
          .limit(1),
      ),
    )
  }

  const rows = await db
    .select({ id: visits.id })
    .from(visits)
    .where(and(...conditions))
    .limit(1)

  return rows[0] ?? null
}

/**
 * Has this exact upload already landed?
 *
 * IDEMPOTENCY WITHOUT AN IDEMPOTENCY COLUMN, and the compromise is worth stating plainly rather
 * than hiding. `photos` has no `idempotency_key` column and `src/db/schema/**` is not this
 * ticket's to change, so the de-duplication key is the storage key's random component — which
 * the client cannot supply. What that leaves is a NARROWER but real check: the same visit, the
 * same uploader, the same byte size, within a short window. A crew tapping Upload three times at
 * a stalled spinner sends three identical buffers, so all three re-encode to the same byte count.
 *
 * WHAT THIS DOES NOT CATCH, honestly: two genuinely different photos of the same driveway that
 * happen to compress to the identical byte size within the window. The consequence of a false
 * positive is one lost photo, and the consequence of a false negative is a duplicate row plus a
 * duplicate stored object. So the window is deliberately SHORT — 60 seconds, roughly a stalled
 * request plus a retry, not a working session — because over a five-minute window a crew
 * legitimately shooting a before/after pair would start losing photos, and silently dropping
 * field evidence is the failure mode this table exists to prevent.
 *
 * REPORTED TO `bedrock` RATHER THAN MIGRATED: a `photos.idempotency_key` column with a partial
 * unique index on (visit_id, idempotency_key) would make this exact rather than heuristic, and
 * would let the client's own key (already accepted and validated in photos.schema.ts) do the
 * work. See the report at the end of this ticket.
 */
const IDEMPOTENCY_WINDOW_MS = 60_000

async function findRecentDuplicate(input: {
  visitId: string
  uploaderUserId: string
  byteSize: number
}): Promise<WrittenPhoto | null> {
  const since = new Date(Date.now() - IDEMPOTENCY_WINDOW_MS)

  const rows = await db
    .select({
      id: photos.id,
      visitId: photos.visitId,
      byteSize: photos.byteSize,
      contentType: photos.contentType,
      takenAt: photos.takenAt,
      moderationStatus: photos.moderationStatus,
    })
    .from(photos)
    .where(
      and(
        eq(photos.visitId, input.visitId),
        eq(photos.uploaderUserId, input.uploaderUserId),
        eq(photos.byteSize, input.byteSize),
        gte(photos.uploadedAt, since),
        isNull(photos.deletedAt),
      ),
    )
    .limit(1)

  const row = rows[0]
  return row === undefined ? null : { ...row, moderationStatus: row.moderationStatus }
}

export type InsertVisitPhotoInput = {
  visitId: string
  uploaderUserId: string
  source: 'crew' | 'customer'
  moderationStatus: 'approved' | 'pending'
  storageKey: string
  contentType: string
  byteSize: number
  caption: string | null
  takenAt: Date | null
  /**
   * The per-visit photo ceiling (TURF-051).
   *
   * PASSED IN RATHER THAN IMPORTED, because the constant lives in `src/actions/photos.schema.ts` and a
   * query module importing from `src/actions` inverts this project's layering (ADR-0001) — the actions
   * layer depends on queries, never the reverse. Threading the number keeps the direction honest, and
   * it also means a test can pin a small ceiling without stubbing a module.
   */
  maxPhotosPerVisit: number
}

/**
 * Authorize the visit, then insert the row.
 *
 * SPLIT FROM THE OBJECT WRITE ON PURPOSE, and the split is what satisfies the ticket's criterion
 * "a failed upload does not leave an orphaned row, and a failed insert does not leave an orphaned
 * object". There is no transaction spanning Postgres and an object store, so the ordering is the
 * whole mechanism:
 *
 *   1. authorize the visit — BEFORE any bytes are stored, so a rejected upload writes nothing
 *      anywhere and costs no storage operation;
 *   2. put the object;
 *   3. insert the row;
 *   4. if (3) fails, DELETE the object.
 *
 * Row-then-object would be strictly worse: a row is what the read path renders, so an orphaned
 * row is a broken photo in a customer's evidence thread, while an orphaned object is an invisible
 * few hundred KB. Given a choice of which side to leak, leak the invisible one. Step 4 makes even
 * that rare — see `deleteOrphanedObject` in the action.
 */
export async function insertVisitPhoto(
  input: InsertVisitPhotoInput,
  viewer: ScopedViewer,
): Promise<Result<WrittenPhoto>> {
  const visit = await findWritableVisit(input.visitId, viewer)
  if (visit === null) return err(VISIT_NOT_FOUND)

  // THE PER-VISIT PHOTO CEILING (TURF-051), checked here rather than only in the action.
  //
  // WHY IT IS AT THE WRITE LAYER: this is the last place before the row lands, and the action's own
  // check is what makes the expensive byte work conditional. Both exist for the same reason
  // `insertArticleImage` re-checks its cap — between the action's count and this insert, a concurrent
  // upload can take the last slot. The action saves a transcode; this one is what keeps the number
  // true.
  //
  // COUNTED FRESH RATHER THAN PASSED IN. A count handed down from the action is a value that was true
  // a transcode ago, and a transcode is the slowest step in the request.
  const [existing] = await db
    .select({ total: count() })
    .from(photos)
    .where(eq(photos.visitId, input.visitId))

  if (Number(existing?.total ?? 0) >= input.maxPhotosPerVisit) {
    return err({
      code: PHOTO_WRITE_ERROR_CODES.tooManyPhotos,
      message: `This visit already has ${input.maxPhotosPerVisit} photos, which is the limit.`,
    })
  }

  // THE INSERT IS WRAPPED, AND THIS IS NOT DEFENSIVE PADDING — it closes a real orphaned-object
  // hole that a test caught. `photos` carries five CHECK constraints and a foreign key, so a
  // violation arrives as a THROWN postgres error, not as an empty `returning()`. The caller's
  // cleanup (`fileStore.delete`) lives on the `!written.ok` branch, so a throw propagated straight
  // past it and left the 300KB object in the bucket forever — the exact failure the ticket's "a
  // failed insert does not leave an orphaned object" criterion names, arriving through the path
  // most likely to actually happen.
  //
  // ADR-0003 § 2 says an unexpected failure should throw rather than be swallowed, and this does
  // not contradict that: the detail is logged in full server-side and the operation still fails.
  // What changes is that it fails as a `Result`, which is the only shape that gets the object
  // deleted. A constraint violation here is also not purely a programming bug — `visit_id`
  // references a row another request can soft-delete between the authorization check and the
  // insert.
  let rows: Array<{
    id: string
    visitId: string
    byteSize: number
    contentType: string
    takenAt: Date | null
    moderationStatus: 'approved' | 'pending' | 'rejected'
  }>
  try {
    rows = await insertRow(input)
  } catch (cause) {
    // Full detail server-side; a code and a safe message out. A postgres error text carries
    // constraint names and column values and must never reach a client.
    console.error('[photos] insert failed', cause)
    return err({
      code: PHOTO_WRITE_ERROR_CODES.insertFailed,
      message: 'That photo could not be saved. Please try again.',
    })
  }

  const row = rows[0]
  if (row === undefined) {
    // A `returning()` yielding nothing after an insert that did not throw should be impossible.
    // It is handled rather than asserted because the caller must delete the object it already
    // wrote, and a throw here would skip that cleanup and orphan it.
    return err({
      code: PHOTO_WRITE_ERROR_CODES.insertFailed,
      message: 'That photo could not be saved. Please try again.',
    })
  }

  return ok(row)
}

function insertRow(input: InsertVisitPhotoInput) {
  return db
    .insert(photos)
    .values({
      visitId: input.visitId,
      uploaderUserId: input.uploaderUserId,
      source: input.source,
      moderationStatus: input.moderationStatus,
      storageKey: input.storageKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
      caption: input.caption,
      takenAt: input.takenAt,
    })
    .returning({
      id: photos.id,
      visitId: photos.visitId,
      byteSize: photos.byteSize,
      contentType: photos.contentType,
      takenAt: photos.takenAt,
      moderationStatus: photos.moderationStatus,
    })
}

/**
 * The pre-flight check, run before a single byte is read.
 *
 * Separate from `insertVisitPhoto` because the ORDER matters for cost: validating the visit
 * first means a request naming a visit the caller may not touch is rejected without buffering
 * 4MB, without invoking the image pipeline, and without a storage operation. That is § 4.3's
 * "before the body is buffered" applied to authorization as well as to size.
 */
export async function assertVisitWritable(
  visitId: string,
  viewer: ScopedViewer,
): Promise<Result<{ visitId: string }>> {
  const visit = await findWritableVisit(visitId, viewer)
  if (visit === null) return err(VISIT_NOT_FOUND)
  return ok({ visitId: visit.id })
}

export { findRecentDuplicate }

/**
 * How many photos this visit already carries (TURF-051).
 *
 * A COUNT RATHER THAN A FETCH: the caller compares against a ceiling, and pulling twenty rows to
 * measure their length is a query that grows for no reason.
 *
 * NO VIEWER ARGUMENT, deliberately. Every caller has already run `assertVisitWritable` on this visit id
 * — the count is not an authorization decision and pretending otherwise by taking a viewer it would not
 * use would make this look like a guard it is not.
 */
export async function countVisitPhotos(visitId: string): Promise<number> {
  const rows = await db.select({ total: count() }).from(photos).where(eq(photos.visitId, visitId))
  return Number(rows[0]?.total ?? 0)
}
