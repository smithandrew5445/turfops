// THE RE-ENCODE STEP — behind an interface we own, like every other external capability.
//
// This exists because docs/security-baseline.md § 4.4 and CLAUDE.md's cost rule are the same
// operation seen from two sides:
//
//   COST: "Compress and resize images on upload (phone photo ≈ 4MB → target ≈ 300KB)." A crew
//   shooting 12 photos a day for a season is ~14GB raw against ~1GB re-encoded, on a storage
//   bill budgeted at a few dollars a month.
//   SECURITY: "re-encoding through an image pipeline discards a polyglot/embedded payload
//   rather than storing it." We decode to a pixel buffer and write NEW bytes. A payload
//   smuggled in a comment segment, an appended ZIP, or a crafted metadata block does not
//   survive that, because nothing from the input container is copied to the output.
//
// WHY AN INTERFACE FOR SOMETHING WITH ONE IMPLEMENTATION.
// `sharp` is a native binding over libvips, and it is the only dependency in this project that
// cannot be swapped by editing one file *unless* we put a seam here. It is also the dependency
// with the worst recent history in this repo: CLAUDE.md records that the entire Next 15 → 16
// major upgrade was forced by 3 high-severity CVEs in sharp/libvips whose only fix was that
// bump. A capability with that track record is exactly the one that must sit behind a contract
// we own — the portability budget's rule is "reject any dependency that can't be swapped
// without touching business logic", and with this seam the swap (to `jimp`, to an `imagemagick`
// subprocess, to a sidecar service) touches this file and nothing in `src/actions`.
//
// WHY WE TAKE THE DEPENDENCY AT ALL, stated against the budget rather than assumed:
//   - It is ALREADY INSTALLED. `sharp@0.35.3` is present as a Next.js dependency (it powers
//     `next/image` optimisation), so this adds nothing to the install, the lockfile, or the
//     Docker image. Adding a *second* image library to avoid the one already in the tree would
//     be strictly worse for both bundle size and CVE surface.
//   - The alternative is not "no dependency". Decoding untrusted JPEG/PNG by hand is far more
//     dangerous than using the maintained library, and NOT re-encoding violates § 4.4.
//   - ON A VPS (phase 2), sharp ships prebuilt binaries for linux-x64 and linux-arm64 glibc and
//     musl; the Dockerfile's node base image is covered, so no compile step runs. The failure
//     mode to know about is an unusual platform with no prebuilt binary, where install falls
//     back to building libvips from source and needs a toolchain. `probe()` below exists so
//     that failure surfaces as a startup check on deploy rather than as a crew tapping Upload
//     at 6am — see the note on it.

import type { Result } from '@/lib/result'
import type { SniffedImageType } from './image-bytes'

export const TRANSCODE_ERROR_CODES = {
  /** The bytes sniffed as an image but the decoder could not read them: truncated, or a
   *  crafted header on non-image data. Not retryable — the same bytes fail the same way. */
  undecodable: 'PHOTO_UNDECODABLE',
  /** The pipeline itself is missing or broken (no native binary, no HEIC support). A
   *  deployment problem, not a user's problem, and reported as such. */
  unavailable: 'PHOTO_PIPELINE_UNAVAILABLE',
} as const

export type TranscodeInput = {
  bytes: Uint8Array
  /** The SNIFFED type, never the declared one. Passed in so the transcoder does not repeat
   *  the security decision that was already made — and cannot disagree with it. */
  sourceType: SniffedImageType
  /**
   * The output envelope. Defaults to `EVIDENCE_PROFILE` when omitted, so every existing caller keeps
   * the behaviour it was written against.
   *
   * A PARAMETER RATHER THAN A SECOND TRANSCODER (TURF-049). The security properties — decode to a
   * pixel buffer, write new bytes, no metadata copied, bomb cap before decode — are identical for
   * every caller and must never fork. Only the size and quality differ, so only the size and quality
   * are configurable. A second implementation would be a second place for § 4.4 to be got wrong.
   */
  profile?: TranscodeProfile
}

/**
 * How large and how compressed the output should be.
 *
 * `maxInputPixels` is deliberately NOT here: the decompression-bomb cap is a security control, not an
 * output preference, and letting a caller raise it would make it a suggestion.
 */
export type TranscodeProfile = {
  readonly maxLongEdgePx: number
  readonly quality: number
}

export type TranscodedImage = {
  bytes: Uint8Array<ArrayBuffer>
  /** What we actually wrote, which is what lands on `photos.content_type`. Always the output
   *  format, so a HEIC input stored as JPEG is recorded as JPEG rather than as its source. */
  contentType: 'image/jpeg'
  width: number
  height: number
}

/**
 * Decode an image and re-encode it to a bounded JPEG, discarding all metadata.
 *
 * `probe` is separate from `transcode` deliberately. A caller that wants to know whether the
 * pipeline works — a health check, a deploy gate — must be able to ask without inventing an
 * image, and without the answer being "an upload failed in the field".
 */
export type ImageTranscoder = {
  transcode(input: TranscodeInput): Promise<Result<TranscodedImage>>
  probe(): Promise<Result<{ library: string; version: string }>>
}

// ---------------------------------------------------------------------------
// The output envelope
// ---------------------------------------------------------------------------

/**
 * Longest edge, in pixels.
 *
 * 2048 rather than 1600 or 1024, and the reason is the subject matter: this photo is evidence.
 * A dispute over whether a walk was salted is settled by being able to see granules on
 * concrete, and a snow photo is a low-contrast white-on-white subject that degrades badly.
 * 2048px on the long edge keeps a driveway legible when zoomed and still lands inside the
 * 300KB target at the quality below.
 */
export const MAX_LONG_EDGE_PX = 2048

/**
 * JPEG quality. 78 with mozjpeg trellis quantisation puts a 12MP phone photo at roughly
 * 200–320KB — the CLAUDE.md target — without the mush that shows up on snow at 65.
 */
export const JPEG_QUALITY = 78

/**
 * ALWAYS JPEG OUT, whatever came in, and this is a security decision as much as a compression
 * one. One output format means one decoder path in every browser that will ever render these,
 * and it means the stored `content_type` is a value WE chose from a one-element set rather than
 * a value derived from attacker-supplied bytes. It also resolves HEIC: an iPhone's native
 * format that half the world cannot display becomes a JPEG at the boundary, once, instead of
 * being converted on every read.
 */
export const OUTPUT_CONTENT_TYPE = 'image/jpeg' as const

/**
 * Bytes the decoder is allowed to expand to.
 *
 * THIS IS THE DECOMPRESSION-BOMB CONTROL, and it is a different control from the upload size
 * cap. A 40KB PNG can declare 30000×30000 pixels and expand to ~3.6GB of raw bitmap — it walks
 * straight past a 10MB request cap and takes the process down. Capping the input's PIXEL COUNT
 * before decode is the only place that is catchable. 40MP is comfortably above any phone
 * camera (a 48MP iPhone Pro shoots 12MP by default; even 48MP is under this) and far below a
 * bomb.
 */
export const MAX_INPUT_PIXELS = 40_000_000

/**
 * The default envelope: a visit photo, which is evidence. `MAX_LONG_EDGE_PX` and `JPEG_QUALITY` above
 * are its values, and the reasoning for each is theirs.
 */
export const EVIDENCE_PROFILE: TranscodeProfile = {
  maxLongEdgePx: MAX_LONG_EDGE_PX,
  quality: JPEG_QUALITY,
}

/**
 * The envelope for a binder article image (TURF-049). Smaller, because the job is different.
 *
 * 1280px, not 2048. The evidence profile is sized so a dispute can be settled by zooming in on
 * granules of salt on concrete. A binder image answers "which of these two similar-looking bolts",
 * renders at content width on a tablet, and is explicitly NOT zoomable — `field-scout`'s rule is that
 * an image a gloved crew must pinch to read is a failed image, so the fix is better authoring, not
 * more pixels. 1280px is still two to three times the width it is displayed at.
 *
 * WHY THIS MATTERS BEYOND STORAGE COST: article images are separate requests from the article
 * document. Four evidence-sized images is ~2MB on one procedure; at this profile it is ~600KB. On a
 * truck's connection that is the difference between a procedure that loads and one a crew gives up on.
 *
 * Quality 82, slightly HIGHER than evidence's 78, which looks backwards and is not. Much of this
 * corpus is a photo of a printed diagram or a screenshot — high-contrast edges and small text, where
 * JPEG ringing is most visible. Spending the quality here costs little at 1280px and buys legibility
 * on exactly the content that needs it.
 */
export const BINDER_PROFILE: TranscodeProfile = {
  maxLongEdgePx: 1280,
  quality: 82,
}
