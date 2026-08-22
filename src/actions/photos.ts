'use server'

import { revalidatePath } from 'next/cache'
import { randomUUID } from 'node:crypto'

import { requirePermission } from '@/auth/guard'
import { buildVisitPhotoKey, type FileStore } from '@/adapters/storage/types'
import {
  containsExifGpsBlock,
  instantFromWallClock,
  readExifDateTimeOriginal,
  sniffImageType,
} from '@/adapters/storage/image-bytes'
import { TRANSCODE_ERROR_CODES, type ImageTranscoder } from '@/adapters/storage/transcoder'
import {
  assertVisitWritable,
  findRecentDuplicate,
  insertVisitPhoto,
  type WrittenPhoto,
} from '@/db/queries/photos-write'
import { BUSINESS_TIME_ZONE } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import {
  MAX_UPLOAD_BYTES,
  PHOTO_SOURCE_BY_ROLE,
  PHOTO_UPLOAD_ERROR_CODES,
  fieldErrorsFrom,
  moderationStatusFor,
  uploadVisitPhotoSchema,
} from './photos.schema'

// THE PHOTO UPLOAD PIPELINE (TURF-022) — the write path `photos` has never had.
//
// WHY THIS FEATURE OUTRANKS NEW SCREENS. For snow work, the photo IS the slip-and-fall defence.
// When a homeowner claims a fall at 6am, the timestamped photo of a cleared and salted walk is
// the evidence, and CLAUDE.md lists liability documentation (timestamps, photos) as a STRUCTURAL
// requirement of snow work. The table had 14 seeded rows, a read path, and no way to create a
// fifteenth — so the documentation requirement was unmeetable by the software that requires it.
//
// ============================================================================
// DECISION 1: SERVER-SIDE BYTES, NOT A PRESIGNED DIRECT-TO-BUCKET PUT
// ============================================================================
//
// The bytes pass through our code. The alternative — hand the client a presigned PUT and let it
// upload straight to the bucket — is cheaper, scales better, and is what a high-volume consumer
// product would do. It is rejected, and the reason is not squeamishness about a 4MB request:
//
//   IT DEFEATS EVERY CONTROL IN § 4 SIMULTANEOUSLY. Magic-byte sniffing, the size cap,
//   re-encoding, and EXIF GPS stripping are all operations on bytes. A presigned PUT means the
//   bytes reach the bucket without passing through any code that could inspect them, so the
//   stored object is whatever the client chose to send. § 4.1, 4.3, 4.4 and 4.5 become
//   aspirations. The partial mitigations — a `Content-Length` condition on the policy, a
//   post-upload validate-and-delete sweep, a Lambda trigger — either don't inspect content at
//   all or reintroduce a server-side processing step while ALSO having stored the raw attacker
//   bytes first, which is precisely what § 4.4 exists to prevent.
//
//   IT WOULD NOT SURVIVE THE PORTABILITY MOVE INTACT. A post-upload validation trigger is a
//   vendor primitive (R2 event notifications, S3 + Lambda) with no equivalent on a MinIO
//   container on a $5 VPS. Rule 3 of the portability budget forbids exactly that shape. The
//   server-side path is identical code on R2, on MinIO, and against a local-disk store.
//
//   THE COST IS AFFORDABLE AT THIS SCALE, and scale is knowable here rather than hypothetical:
//   ~150 properties, two crews, roughly a dozen photos a day. That is single-digit megabytes per
//   minute at the busiest, on a request path with a 4MB cap. Choosing the architecture that
//   scales to a million users at the price of the security controls would be trading a real
//   control for an imaginary requirement — and "not for sale, no multi-tenancy, ever" (CLAUDE.md)
//   means the imaginary requirement stays imaginary.
//
// A ROUTE HANDLER RATHER THAN A SERVER ACTION, which is the one place this diverges from
// ADR-0002's default. See the long note in src/app/api/photos/route.ts: Server Actions are the
// default write path and remain so for every other write in the app, but they carry a 1MB body
// limit whose only fix is `serverActions.bodySizeLimit` in next.config.ts — a file this round
// belongs to another agent, and more importantly a GLOBAL setting, so raising it to 10MB would
// raise it for all 16 existing write actions rather than for the one that handles files. A route
// handler bounds the large body to the one endpoint that wants one. `src/actions/README.md`
// already names "file uploads" as legitimate route-handler territory.
//
// ============================================================================
// DECISION 2: RE-ENCODING IS MANDATORY. THE UPLOAD FAILS CLOSED.
// ============================================================================
//
// If the image pipeline is unavailable, the upload FAILS and stores nothing. Storing the original
// bytes as a fallback was considered and rejected, because "best-effort re-encode" means the
// security control silently becomes optional exactly when something is already wrong — and the
// object it would store is the raw, unvalidated, GPS-bearing, possibly-polyglot buffer, on a
// customer's property record, indistinguishable afterwards from a properly processed one. § 4.4
// is a control, and a control with a bypass triggered by a dependency failure is not a control.
//
// THE OBJECTION IS REAL AND I AM NOT WAVING IT AWAY: fail-closed means a crew in the field cannot
// document a job. There IS a third answer, and it is not a fallback — it is making the failure
// almost impossible and, when it happens, LOUD AND EARLY rather than at 6am:
//
//   1. `probe()` on the transcoder, so a deploy or health check can assert the pipeline works
//      without waiting for a crew to discover it. A missing native binary is a deployment defect
//      and belongs in a deployment's feedback loop.
//   2. The two failure modes are DISTINGUISHABLE in the response, because they need opposite
//      behaviour from the client: `PHOTO_UNDECODABLE` means these bytes will never work (retake
//      the photo, do not retry) and `PHOTO_PIPELINE_UNAVAILABLE` means our server is broken
//      (keep the photo on the device, this is worth retrying). Collapsing them into "upload
//      failed" is what makes a crew delete their only copy of the evidence.
//   3. The message never says "saved". § 4's field-reality corollary: a crew who believes a
//      photo saved and finds it did not is the worst outcome, worse than being told up front.
//
// ============================================================================
// DECISION 3: THE UPLOAD PATH DOES NOT ACCEPT `source: 'customer'` YET
// ============================================================================
//
// `source` is set from the session's ROLE and the only enabled roles are `office` and `crew`,
// both of which produce `crew`. There is no request field for it and no code path that writes
// `customer`. That is not an oversight — it is the correct state while the portal is future work,
// and it is stronger than validating a client-supplied value:
//
//   The `customer` ROLE ITSELF is declared and not enabled, with an empty permission set that
//   fails every check closed (security-baseline § 1). So a `customer`-sourced photo has no
//   authenticated author who could create it. An upload path accepting `source: 'customer'` today
//   would be an UNAUTHENTICATED write endpoint for untrusted external images, built before the
//   moderation UI that is supposed to review them — a hole with no user.
//
// WHAT THIS TICKET DOES SHIP FOR IT, because the criterion is real and testable: the
// source→moderation mapping is implemented, enforced, and tested. `PHOTO_SOURCE_BY_ROLE` and
// `moderationStatusFor` are the whole policy in two expressions, so enabling the portal means
// granting a role, not finding this logic. And a `customer` photo lands `pending` and is
// therefore invisible in the property thread — which the READ path already enforces
// (property-activity.ts filters `moderation_status = 'approved'`), and which the test asserts by
// inserting a pending row and checking it does not render, rather than by asserting a default.
//
// MODERATION IS A STATE ON THE ROW, NOT A WORKFLOW, and deliberately: `moderation_status` exists
// and defaults correctly, `photo:moderate` exists as a permission, and there is NO approve/reject
// action in this ticket. A moderation queue with no customer uploads to moderate would be a
// screen built for zero rows.

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

export type UploadVisitPhotoDeps = {
  fileStore: FileStore
  transcoder: ImageTranscoder
  /** Injected so a test can pin the storage key. Production passes nothing and gets a UUID. */
  randomId?: () => string
}

export type UploadedPhoto = WrittenPhoto & {
  /** Bytes we received, so a caller can show "4.1MB → 287KB". Field-useful: it is the visible
   *  evidence that the compression the cost rule depends on actually happened. */
  originalByteSize: number
}

/**
 * Upload one photo against one visit.
 *
 * THE ORDER OF THE STEPS IS THE SECURITY DESIGN, not an implementation detail, so it is spelled
 * out here and each step names the rule it satisfies:
 *
 *   1. AUTHORIZE (`photo:write`) — first statement, before anything is read (§ 4.7, ADR-0002).
 *   2. SIZE CAP on the declared length, before buffering (§ 4.3).
 *   3. VALIDATE the metadata with Zod (ADR-0002).
 *   4. AUTHORIZE THE VISIT — before bytes are buffered, so an unauthorized request costs no
 *      memory, no CPU and no storage call.
 *   5. BUFFER, and re-check the actual length. The declared length is a header.
 *   6. SNIFF the magic bytes. The client's declared content type is never read (§ 4.1).
 *   7. READ EXIF DateTimeOriginal out of the original bytes (§ 4.5, the preserve half).
 *   8. RE-ENCODE, discarding all metadata including GPS (§ 4.4, § 4.5 strip half).
 *   9. SERVER-GENERATE the key from the SNIFFED type (§ 4.2).
 *  10. PUT the object, then INSERT the row; delete the object if the insert fails.
 */
export async function uploadVisitPhoto(
  input: unknown,
  file: { bytes: Uint8Array; declaredByteSize: number },
  deps: UploadVisitPhotoDeps,
): Promise<Result<UploadedPhoto>> {
  // 1. AUTHORIZE. First statement. Both office and crew hold `photo:write`; WHICH visit they may
  //    attach to is a separate check at step 4, because the permission does not carry a row.
  const auth = await requirePermission('photo:write')
  if (!auth.ok) return auth

  const source = PHOTO_SOURCE_BY_ROLE[auth.data.role]
  const moderationStatus = moderationStatusFor(source)

  // 2. SIZE CAP on what the request CLAIMS, checked first because it is free and it is the only
  //    check that can happen before memory is committed.
  if (file.declaredByteSize > MAX_UPLOAD_BYTES) return err(tooLarge())

  // 3. VALIDATE the metadata.
  const parsed = uploadVisitPhotoSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: PHOTO_UPLOAD_ERROR_CODES.validationFailed,
      message: 'That upload could not be saved. Check the highlighted fields.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const { visitId, caption, takenAt, idempotencyKey } = parsed.data
  const viewer = { role: auth.data.role, scope: auth.data.scope }

  // 4. AUTHORIZE THE VISIT BEFORE ANY WORK ON THE BYTES — no buffering measured, no image pipeline
  //    invoked, no storage call, and no duplicate lookup. `insertVisitPhoto` re-runs the same check
  //    at insert time, which closes the TOCTOU window rather than relying on this one.
  //
  //    THIS CHECK IS DELIBERATELY AHEAD OF THE IDEMPOTENCY LOOKUP, and the ordering is a security
  //    property rather than an optimisation: the dedup query takes a client-supplied `visitId`, so
  //    running it first would answer "does a photo of this size exist on that visit" for a visit
  //    the caller has no right to. It is a narrow leak — the query also matches on the caller's own
  //    user id, so only their own photos can be found — but a narrow leak from an unauthorized
  //    identifier is still one, and it costs nothing to close.
  const writable = await assertVisitWritable(visitId, viewer)
  if (!writable.ok) return writable

  // 5. THE REAL LENGTH, not the declared one. A `Content-Length` header is a claim, and a
  //    chunked request may not carry one at all — so the cap is enforced twice, once cheaply on
  //    the claim and once authoritatively on the buffer. The route handler ahead of this
  //    streams with a hard ceiling so this is a backstop rather than the only guard.
  if (file.bytes.byteLength === 0) {
    return err({
      code: PHOTO_UPLOAD_ERROR_CODES.empty,
      message: 'That file is empty. Please retake the photo.',
    })
  }
  if (file.bytes.byteLength > MAX_UPLOAD_BYTES) return err(tooLarge())

  // 6. SNIFF. THE CLIENT'S DECLARED CONTENT TYPE IS NOT CONSULTED ANYWHERE IN THIS FUNCTION —
  //    it is not a parameter, so there is no variable holding it to accidentally trust.
  //    `photo.jpg` that is really a shell script dies here, on its bytes.
  const sniffed = sniffImageType(file.bytes)
  if (sniffed === null) {
    return err({
      code: PHOTO_UPLOAD_ERROR_CODES.notAnImage,
      // Does not say WHAT we think it is. An attacker probing which formats the sniffer
      // recognises gets one answer for every rejection.
      message: 'That file is not a supported image. Use a JPEG, PNG, WebP or HEIC photo.',
    })
  }

  // 7. EXIF TIMESTAMP, read from the ORIGINAL bytes — it is about to be destroyed by step 8, and
  //    that ordering is the entire resolution of § 4.5's two opposing demands (strip the
  //    metadata, keep the timestamp).
  //
  //    EXIF WINS OVER THE CLIENT-SUPPLIED VALUE when both are present, because one we read out of
  //    the file ourselves and the other arrives in a request body. For a liability timestamp that
  //    precedence is the whole point.
  const exifWallClock = readExifDateTimeOriginal(file.bytes)
  const exifInstant =
    exifWallClock === null ? null : instantFromWallClock(exifWallClock, BUSINESS_TIME_ZONE)
  const resolvedTakenAt = exifInstant ?? takenAt

  // 8. RE-ENCODE. Mandatory (decision 2): a failure here returns and stores nothing.
  const transcoded = await deps.transcoder.transcode({ bytes: file.bytes, sourceType: sniffed })
  if (!transcoded.ok) return transcoded

  // A belt-and-braces assertion of the § 4.5 property on the actual output. The transcoder is
  // supposed to drop the metadata block; this checks the bytes rather than trusting the option,
  // because the cost of being wrong is storing the coordinates of a customer's house.
  if (containsExifGpsBlock(transcoded.data.bytes)) {
    console.error('[photos] transcoder emitted a GPS block; refusing to store')
    return err({
      code: TRANSCODE_ERROR_CODES.unavailable,
      message: 'Photo processing is unavailable right now. The photo was not saved.',
    })
  }

  // IDEMPOTENCY. Checked here, after the re-encode, because the output byte size is the
  // comparison key — see `findRecentDuplicate` for what this does and does not catch. Done
  // BEFORE the object write so a retry costs no storage operation.
  if (idempotencyKey !== null) {
    const existing = await findRecentDuplicate({
      visitId,
      uploaderUserId: auth.data.session.userId,
      byteSize: transcoded.data.bytes.byteLength,
    })
    if (existing !== null) {
      // The SUCCESS shape, not a conflict error. A retry that finds its own earlier write
      // succeeded should look like a success to the crew — they tapped Upload and the photo is
      // there. Returning an error would make them retake it.
      return ok({ ...existing, originalByteSize: file.bytes.byteLength })
    }
  }

  // 9. THE KEY IS SERVER-GENERATED, from the SNIFFED type (§ 4.2). Note what is NOT here: the
  //    uploaded filename. It is never read, never joined into a path, never logged, never echoed.
  //    There is no variable in this function holding it.
  //
  //    Keyed on the OUTPUT content type rather than the sniffed input, so a HEIC that we stored
  //    as JPEG gets a `.jpg` key and the extension matches the bytes. A `.heic` key over JPEG
  //    bytes would be a small lie that some future tool would believe.
  const keyResult = buildVisitPhotoKey({
    visitId,
    contentType: transcoded.data.contentType,
    takenAt: resolvedTakenAt ?? new Date(),
    randomId: (deps.randomId ?? randomUUID)(),
  })
  if (!keyResult.ok) return keyResult

  // 10. OBJECT FIRST, THEN ROW. There is no transaction across Postgres and object storage, so
  //     the ordering is the only tool: an orphaned object is an invisible 300KB, while an
  //     orphaned row is a broken image in a customer's evidence thread. Leak the invisible one.
  const stored = await deps.fileStore.put({
    key: keyResult.data,
    body: transcoded.data.bytes,
    contentType: transcoded.data.contentType,
    // Immutable once written, so a browser revisiting the property record does not re-fetch
    // 300KB per photo per page view. `private` because the object is served through a
    // short-lived signed URL and must not be cached by a shared proxy.
    cacheControl: 'private, max-age=31536000, immutable',
  })
  if (!stored.ok) {
    return err({
      code: PHOTO_UPLOAD_ERROR_CODES.storageUnavailable,
      // NAMES THE RETRY, because ADR-0003 § 3 makes a failed field write an expected outcome on
      // one bar of signal, and because the crew must know the photo is NOT saved.
      message: 'The photo could not be uploaded. Keep it on your device and try again.',
    })
  }

  const written = await insertVisitPhoto(
    {
      visitId,
      // FROM THE SESSION, never the body (§ 4, and the ticket's criterion). A forgeable
      // "who took this" is worse than none, because it is believed in a dispute.
      uploaderUserId: auth.data.session.userId,
      source,
      moderationStatus,
      storageKey: stored.data.key,
      contentType: transcoded.data.contentType,
      // MEASURED FROM WHAT WE WROTE, not from what the client claimed and not from the input.
      // The ticket says so explicitly, and it is what makes the ~300KB target auditable in SQL
      // rather than merely intended.
      byteSize: transcoded.data.bytes.byteLength,
      caption,
      takenAt: resolvedTakenAt,
    },
    viewer,
  )

  if (!written.ok) {
    // THE ORPHAN CLEANUP, and this is the FIRST PRODUCTION CALLER `fileStore.delete` has ever
    // had. It was implemented in both adapters and called only from fake.test.ts, which means
    // until now nothing in this app could remove a stored object.
    //
    // Failure to delete is logged and NOT surfaced: the caller's upload already failed and the
    // error they need is the insert's, not a second one about cleanup. A leaked object is a few
    // hundred KB and a log line to reconcile against; replacing a real error message with
    // "cleanup failed" would tell the crew nothing they can act on.
    const cleanup = await deps.fileStore.delete(stored.data.key)
    if (!cleanup.ok) {
      console.error('[photos] orphaned object left in storage', {
        key: stored.data.key,
        reason: cleanup.error.code,
      })
    }
    return written
  }

  // The property record renders the evidence thread, so it must re-read. Path-based rather than
  // tag-based: this project has no cache tags wired, and the visit's property id is not in scope
  // here — revalidating the collection route is enough to drop the cached record pages.
  revalidatePath('/properties')

  return ok({ ...written.data, originalByteSize: file.bytes.byteLength })
}

function tooLarge() {
  return {
    code: PHOTO_UPLOAD_ERROR_CODES.tooLarge,
    // States the limit in the units a person thinks in. A vague "file too large" on a field
    // device leads to repeated attempts with the same photo.
    message: `That photo is too large. The limit is ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))}MB.`,
  }
}

