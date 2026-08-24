import 'server-only'

import { BUSINESS_TIME_ZONE } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'

import {
  containsExifGpsBlock,
  instantFromWallClock,
  readExifDateTimeOriginal,
  sniffImageType,
} from './image-bytes'
import {
  TRANSCODE_ERROR_CODES,
  type ImageTranscoder,
  type TranscodeProfile,
  type TranscodedImage,
} from './transcoder'

// THE BYTE-HANDLING STEPS EVERY IMAGE UPLOAD SHARES (extracted for TURF-049).
//
// WHY THIS EXISTS. `uploadVisitPhoto` had ten numbered steps whose ORDER IS THE SECURITY DESIGN. Steps
// 5 through 8 — real length, magic-byte sniff, EXIF timestamp read, mandatory re-encode, GPS re-assert
// on the output — contain nothing about visits. Binder article images need exactly those steps and
// exactly that order, so the choice was to copy them or to name them. Copied, they would drift, and the
// drift would be silent: one path would start accepting bytes the other rejects, and the one that
// accepted more would be the vulnerability.
//
// WHAT IS DELIBERATELY *NOT* IN HERE, because it is the caller's and differs per caller:
//
//   - AUTHORIZATION. `photo:write` scoped to a visit row vs `info:write` which is office-only and has
//     no row to scope by. Putting a permission check in a shared byte helper would make the two callers
//     look interchangeable when their authorization models are not.
//   - THE SIZE CAP on the DECLARED length. That belongs before buffering, which is above this.
//   - THE KEY, THE ROW, AND IDEMPOTENCY. Different tables, different key layouts, and a crew on one
//     bar of signal needs retry-dedup while an office desktop does not.
//
// So this function's contract is narrow on purpose: bytes in, safe bytes plus what we learned from the
// originals out. It makes no decision a caller could disagree with.
//
// THE ORDERING THAT MATTERS MOST, restated because it is easy to "tidy" and break: the EXIF timestamp
// is read BEFORE the re-encode. § 4.5 has two opposing demands — strip the metadata, keep the timestamp
// — and reading first is the entire resolution. Move the read after the transcode and it returns null
// forever, silently, and every photo's `taken_at` quietly falls back to the client's claim.

/** Bytes that failed a check, with the caller-facing reason. Codes match the photo path's, so an
 *  existing client that already handles these needs no change. */
export const PREPARE_IMAGE_ERROR_CODES = {
  empty: 'PHOTO_EMPTY',
  tooLarge: 'PHOTO_TOO_LARGE',
  notAnImage: 'PHOTO_NOT_AN_IMAGE',
} as const

export type PreparedImage = {
  /** The re-encoded output. Nothing from the input container survives into these bytes. */
  readonly image: TranscodedImage
  /** EXIF DateTimeOriginal from the ORIGINAL bytes, resolved to an instant, or null if absent. The
   *  caller decides whether it wants this — a binder image has no meaningful capture time. */
  readonly exifTakenAt: Date | null
  /** What we received, so a caller can show "4.1MB → 287KB" — visible evidence that the compression
   *  the cost rule depends on actually happened. */
  readonly originalByteSize: number
}

export type PrepareImageInput = {
  readonly bytes: Uint8Array
  /** The authoritative ceiling, enforced on the BUFFER rather than on a header. The caller should also
   *  have checked the declared length before buffering; this is the backstop that cannot be lied to. */
  readonly maxBytes: number
  /** The output envelope — `EVIDENCE_PROFILE` or `BINDER_PROFILE`. Required here, unlike on
   *  `transcode` itself, because a caller reaching this helper is choosing a pipeline deliberately and
   *  should say which. An implicit default is how a binder image ends up stored at evidence size. */
  readonly profile: TranscodeProfile
}

/**
 * Validate, sniff, read the timestamp, and re-encode. Returns bytes that are safe to store.
 *
 * Every failure is terminal and stores nothing. There is no path through this function that returns
 * bytes which were not produced by the transcoder.
 */
export async function prepareImageForStorage(
  input: PrepareImageInput,
  transcoder: ImageTranscoder,
): Promise<Result<PreparedImage>> {
  // THE REAL LENGTH, not a declared one. A `Content-Length` is a claim and a chunked request may not
  // carry one at all.
  if (input.bytes.byteLength === 0) {
    return err({
      code: PREPARE_IMAGE_ERROR_CODES.empty,
      message: 'That file is empty. Please try again.',
    })
  }
  if (input.bytes.byteLength > input.maxBytes) {
    return err({
      code: PREPARE_IMAGE_ERROR_CODES.tooLarge,
      message: 'That image is too large.',
    })
  }

  // SNIFF. THE CLIENT'S DECLARED CONTENT TYPE IS NOT A PARAMETER OF THIS FUNCTION, so there is no
  // variable holding it to accidentally trust. `photo.jpg` that is really a shell script dies here.
  const sniffed = sniffImageType(input.bytes)
  if (sniffed === null) {
    return err({
      code: PREPARE_IMAGE_ERROR_CODES.notAnImage,
      // Does not say what we think it IS. An attacker probing which formats the sniffer recognises
      // gets one answer for every rejection.
      message: 'That file is not a supported image. Use a JPEG, PNG, WebP or HEIC image.',
    })
  }

  // EXIF TIMESTAMP FROM THE ORIGINAL BYTES — see the header note. This must stay above the transcode.
  const exifWallClock = readExifDateTimeOriginal(input.bytes)
  const exifTakenAt =
    exifWallClock === null ? null : instantFromWallClock(exifWallClock, BUSINESS_TIME_ZONE)

  // RE-ENCODE. Mandatory: a failure here returns and stores nothing.
  const transcoded = await transcoder.transcode({
    bytes: input.bytes,
    sourceType: sniffed,
    profile: input.profile,
  })
  if (!transcoded.ok) return transcoded

  // BELT AND BRACES ON THE ACTUAL OUTPUT. The transcoder is supposed to drop the metadata block; this
  // checks the bytes rather than trusting the option, because the cost of being wrong is storing the
  // coordinates of a customer's house inside the image file.
  if (containsExifGpsBlock(transcoded.data.bytes)) {
    console.error('[storage] transcoder emitted a GPS block; refusing to store')
    return err({
      code: TRANSCODE_ERROR_CODES.unavailable,
      message: 'Image processing is unavailable right now. The image was not saved.',
    })
  }

  return ok({
    image: transcoded.data,
    exifTakenAt,
    originalByteSize: input.bytes.byteLength,
  })
}
