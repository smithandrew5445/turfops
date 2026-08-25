import { z } from 'zod'

// Zod for the photo upload (TURF-022). PARSE, DON'T TRUST — and on this boundary that phrase
// has a sharper meaning than usual, because the untrusted thing is not just a form field.
//
// AN UPLOAD HAS TWO INPUT CHANNELS AND THEY NEED DIFFERENT TREATMENT:
//
//   The METADATA (which visit, a caption, when it was taken) is a normal request body, and this
//   file is what validates it.
//   The BYTES cannot be validated by a schema at all. No Zod refinement can tell a JPEG from a
//   PHP script with a JPEG header. That check lives in `sniffImageType`
//   (src/adapters/storage/image-bytes.ts) and runs on the buffer, and the two are complementary
//   rather than alternatives.
//
// WHAT IS DELIBERATELY ABSENT FROM THIS SCHEMA, because absence is the control:
//
//   `uploaderUserId` — comes from the session. A body field would let any caller attribute a
//     photo to another employee, and `photos.uploader_user_id` exists to answer "who took this"
//     in a liability dispute (schema comment). A forgeable answer to that question is worse than
//     no answer, because it is believed.
//   `source` — derived from the session's ROLE, never sent. See the note on `PHOTO_SOURCE_BY_ROLE`.
//   `moderationStatus` — derived from `source`. A client that could send `approved` would
//     bypass § 4.8 moderation entirely with one changed string.
//   `contentType` — the client's declared type is not merely untrusted, it is UNUSED. We do not
//     accept it and compare it; we do not accept it at all. § 4.1 says to "reject on mismatch
//     between sniffed type and declared type", and taking no declaration is the strictly
//     stronger version of that rule — there is no mismatch to get wrong, and no path by which a
//     declared value could be written to the column by mistake.
//   `storageKey` and any filename — server-generated (§ 4.2). The uploaded filename is discarded
//     without being read, logged, or echoed.
//   `byteSize` — measured from what we actually wrote (the ticket's own criterion).

/** UUID v4-shaped, matching the pattern used by the equipment and visit schemas so all four
 *  boundaries reject the same set of ids. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const uuidField = (label: string) =>
  z.string().trim().regex(UUID, `${label} is not a valid id.`)

/**
 * Caption. Optional, and '' means "not recorded" rather than an empty caption — the column is
 * nullable and stays null, matching `optionalText` in equipment.schema.ts.
 *
 * 500 chars because a liability caption is a sentence or two ("salted both walks, homeowner's
 * car blocking the second bay"), not an essay. The text is stored raw and rendered as TEXT:
 * § 4.9 forbids `dangerouslySetInnerHTML` on anything user-supplied, so React's own escaping is
 * the XSS control and stripping tags here would corrupt a legitimate caption containing `<`.
 */
const captionField = z
  .string()
  .trim()
  .max(500, 'That caption is too long.')
  .nullish()
  .transform((value) => (value === '' || value === null || value === undefined ? null : value))

/**
 * When the photo was taken, per the client.
 *
 * WHY WE ACCEPT A CLIENT TIMESTAMP AT ALL, given everything above about not trusting the
 * client: because the alternative is worse and the field is honestly weak. `taken_at` is the
 * liability-relevant timestamp, EXIF is stripped by most sharing paths, and an offline crew
 * uploads hours after the work — so `uploaded_at` is not a substitute. The precedence is:
 * EXIF from the actual bytes first (authoritative, because we read it out of the file
 * ourselves), then this field, then null.
 *
 * NOT `uploaded_at`, which is `defaultNow()` server-side and NOT settable here. A crew tablet
 * cannot rewrite when the server received a photo. So the forgeable field and the unforgeable
 * field are both on the row, and a dispute can compare them.
 *
 * Bounded on both sides. Forward: a photo cannot be taken in the future, with an hour of slack
 * for a tablet with a skewed clock — an unbounded future date would sort a photo above every
 * real record forever. Backward: two years, because this is field documentation and not an
 * archive import.
 */
const MAX_CLOCK_SKEW_MS = 60 * 60 * 1000
const MAX_BACKDATE_MS = 2 * 365 * 24 * 60 * 60 * 1000

export const takenAtField = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    const parsed = Date.parse(value)
    if (Number.isNaN(parsed)) {
      context.addIssue({ code: 'custom', message: 'That capture time is not a valid date.' })
      return z.NEVER
    }
    const now = Date.now()
    if (parsed > now + MAX_CLOCK_SKEW_MS) {
      context.addIssue({ code: 'custom', message: 'That capture time is in the future.' })
      return z.NEVER
    }
    if (parsed < now - MAX_BACKDATE_MS) {
      context.addIssue({ code: 'custom', message: 'That capture time is too far in the past.' })
      return z.NEVER
    }
    return new Date(parsed)
  })

/**
 * An idempotency key, supplied by the client (src/actions/README.md: "Five taps at a spinner
 * create one record").
 *
 * THIS MATTERS MORE FOR A PHOTO THAN FOR ANY OTHER WRITE IN THE APP, and the reason is the
 * failure it prevents rather than the duplicate row. A crew member on one bar taps Upload, the
 * 4MB request times out at the client while the SERVER completes it, and they tap again. Without
 * a key that is two rows and — the part that actually costs money — two objects in the bucket,
 * on a storage bill budgeted at a few dollars a month. With three retries it is four.
 *
 * Optional, because the honest state today is that no client sends one yet: it is here so the
 * field UI has a contract to write against, and an absent key means "no de-duplication", not
 * "reject". See `photos-write.ts` for the enforcement, which is a query, not a constraint —
 * `photos` has no idempotency column and this ticket does not own the schema.
 */
const idempotencyKeyField = z
  .string()
  .trim()
  .max(200, 'That upload key is too long.')
  .nullish()
  .transform((value) => (value === '' || value === null || value === undefined ? null : value))

/** The metadata half of an upload. The bytes are validated elsewhere, by the sniffer. */
export const uploadVisitPhotoSchema = z.object({
  visitId: uuidField('The visit'),
  caption: captionField,
  takenAt: takenAtField,
  idempotencyKey: idempotencyKeyField,
})

export type UploadVisitPhotoInput = z.infer<typeof uploadVisitPhotoSchema>

/** Flatten a Zod error into the `fields` map the form renders inline (ADR-0003). */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.') || 'form'
    fields[key] ??= issue.message
  }
  return fields
}

// ---------------------------------------------------------------------------
// Limits and policy
// ---------------------------------------------------------------------------

// THESE LIVE HERE RATHER THAN BESIDE THE ACTION, AND NOT BY PREFERENCE — a `'use server'` module
// may export ONLY async functions. Next compiles every export of such a file into a callable
// server-action endpoint, so `export const MAX_UPLOAD_BYTES = ...` is a build error:
//
//   Error: Only async functions are allowed to be exported in a "use server" file.
//
// Worth recording because NEITHER `tsc --noEmit` NOR `eslint` catches it — it surfaced only when a
// request actually hit the route, as a 500 on an unrelated page. Anything shared with the route
// handler that is not an async function belongs in this file, which is a plain module.

/**
 * Largest upload we accept, before compression.
 *
 * 12MB rather than § 4.3's "~10MB", by one deliberate notch: a modern phone's HDR photo at full
 * resolution runs 6-9MB and a 48MP burst frame can exceed 10MB. A cap that rejects a photo the
 * device actually produced would be discovered by a crew in a snowstorm, and the rejection would be
 * indistinguishable to them from the app being broken. The cap's job is to stop a denial-of-service
 * and a billing incident, and 12MB does that just as well as 10MB — the stored output is ~300KB
 * either way, because the re-encode is what determines what we keep.
 */
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024

/** How many photos one request may carry (§ 4.3's file-count cap). One, today: the field UI uploads
 *  per-photo so a failure loses one photo rather than a batch, and a multi-file request would need
 *  partial-success semantics that nothing currently consumes. */
export const MAX_FILES_PER_REQUEST = 1

/**
 * How many photos one visit may carry (TURF-051).
 *
 * THE COST CEILING, and it was missing entirely. `MAX_UPLOAD_BYTES` bounds one REQUEST and
 * `MAX_FILES_PER_REQUEST` bounds one request's file count — neither bounds how many requests arrive.
 * `findRecentDuplicate` is retry-dedup, not a cap: it matches on identical byte size from the same
 * uploader, so distinct photos sail past it. So before this constant, one authenticated caller could
 * upload photos to a visit forever, at ~300KB stored each, into a bucket whose lock rule prevents
 * deletion for 120 days.
 *
 * 20 IS FAR ABOVE REAL USE AND THAT IS THE POINT. The seeded demo carries 14 photos across 71 visits.
 * A genuinely photo-heavy job — a snow event with before/after on four zones plus materials — is under
 * ten. A crew who legitimately needs a twenty-first photo on one visit is describing a job that should
 * have been two visits, so the cap doubles as a nudge rather than only a limit.
 *
 * ENFORCED FOR EVERY DEPLOYMENT, not just the demo. A flag that switched this per-deployment would put
 * the untested branch on the owner's own instance (see src/lib/demo/demo-mode.ts), and the owner has no
 * use for an unbounded photo count either.
 */
export const MAX_PHOTOS_PER_VISIT = 20

export const PHOTO_UPLOAD_ERROR_CODES = {
  tooLarge: 'PHOTO_TOO_LARGE',
  notAnImage: 'PHOTO_NOT_AN_IMAGE',
  empty: 'PHOTO_EMPTY',
  tooMany: 'PHOTO_TOO_MANY',
  validationFailed: 'VALIDATION_FAILED',
  storageUnavailable: 'PHOTO_STORAGE_UNAVAILABLE',
} as const

/**
 * Role -> `photos.source`. The ONLY way this column is ever set (§ 4.8).
 *
 * A total map rather than a conditional, so adding `customer` to `ENABLED_ROLES` forces a decision
 * here about what its uploads are, rather than inheriting one by default.
 */
export const PHOTO_SOURCE_BY_ROLE = {
  office: 'crew',
  crew: 'crew',
  customer: 'customer',
} as const satisfies Record<string, 'crew' | 'customer'>

/**
 * `source` -> `moderation_status`. § 4.8: an untrusted external upload is a REQUEST, not a service
 * record. A crew photo is a service record and lands `approved`; the database agrees
 * (`photos_only_customer_photos_moderated` rejects a pending crew photo outright).
 *
 * NOTE THAT OFFICE MAPS TO `crew`, NOT A THIRD VALUE. The enum has two members, and the owner
 * uploading from the office screen is producing a service record just as a crew member is —
 * `uploader_user_id` is what distinguishes who took it. Inventing an `office` source would be a
 * schema change for a distinction already recorded.
 */
export function moderationStatusFor(source: 'crew' | 'customer'): 'approved' | 'pending' {
  return source === 'customer' ? 'pending' : 'approved'
}
