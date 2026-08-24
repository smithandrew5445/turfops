import 'server-only'

import { err, ok, type Result } from '@/lib/result'
import {
  EVIDENCE_PROFILE,
  MAX_INPUT_PIXELS,
  OUTPUT_CONTENT_TYPE,
  TRANSCODE_ERROR_CODES,
  type ImageTranscoder,
  type TranscodeInput,
  type TranscodedImage,
} from './transcoder'

// THE ONLY FILE IN THIS REPO THAT MAY IMPORT `sharp`. Business logic imports `ImageTranscoder`
// from ./transcoder; a swap to another library replaces this file and touches nothing else
// (src/adapters/README.md).
//
// THE IMPORT IS DYNAMIC, AND THAT IS LOAD-BEARING, not a style choice.
// `sharp` is a native binding. A static `import sharp from 'sharp'` here would be resolved at
// module-evaluation time by anything that transitively imports the upload action — including
// `next build`, which must run with no database and no credentials (this project's build
// verification runs with DATABASE_URL, AUTH_SECRET and AUTH_URL unset). On a platform with no
// prebuilt binary, that turns a missing optional native dependency into a BUILD failure of the
// whole app rather than a degraded single feature. Loading it on first use keeps the blast
// radius at "photo upload reports the pipeline is unavailable", which is a `Result` a caller
// can act on (ADR-0003 § 1).

// THE SHAPE WE USE, DECLARED RATHER THAN `typeof import('sharp')`, and this is a typing
// workaround worth explaining so nobody "simplifies" it back.
//
// sharp 0.35's ESM declaration file (`dist/index.d.mts`) exports its members individually and
// declares NO callable default export — `typeof import('sharp')` is therefore an object type with
// no call signature, and `sharp(buffer)` does not typecheck against it even though it is the
// documented API and works at runtime. Rather than casting through `unknown` at the call site
// (which would discard checking on the whole pipeline chain), this names the two members we
// actually touch: the constructor and `format`/`versions`. The `Sharp` and `FormatEnum` types
// still come from the package, so the method chain below is fully checked.
type SharpModule = {
  (input: Uint8Array, options?: import('sharp').SharpOptions): import('sharp').Sharp
  format: import('sharp').FormatEnum
  versions: { sharp: string; vips?: string }
}

let cached: SharpModule | null = null
let loadFailure: unknown = null

async function loadSharp(): Promise<Result<SharpModule>> {
  if (cached !== null) return ok(cached)
  // Remembered, so a broken install costs one failed require rather than one per upload
  // attempt. A native module that failed to load will not start working within a process.
  if (loadFailure !== null) return unavailable('load', loadFailure)

  try {
    const mod: unknown = await import('sharp')
    // The interop dance: under CJS the module object IS the callable, under ESM it is on
    // `.default`. Checked at runtime rather than assumed, because getting it wrong yields "not a
    // function" on the first upload rather than at load.
    const candidate =
      typeof mod === 'function'
        ? mod
        : (mod as { default?: unknown }).default
    if (typeof candidate !== 'function') {
      throw new Error('sharp did not resolve to a callable module')
    }
    cached = candidate as SharpModule
    return ok(cached)
  } catch (cause) {
    loadFailure = cause
    return unavailable('load', cause)
  }
}

function unavailable(operation: string, detail: unknown) {
  // Full detail server-side; a code and a safe message out (ADR-0003 § 2). A native loader
  // error text contains absolute filesystem paths, so it must never reach a client.
  console.error(`[transcoder:sharp] ${operation} failed`, detail)
  return err({
    code: TRANSCODE_ERROR_CODES.unavailable,
    message: 'Photo processing is unavailable right now. The photo was not saved.',
  })
}

export function createSharpTranscoder(): ImageTranscoder {
  return {
    async probe(): Promise<Result<{ library: string; version: string }>> {
      const loaded = await loadSharp()
      if (!loaded.ok) return loaded
      return ok({ library: 'sharp', version: loaded.data.versions.sharp })
    },

    async transcode(input: TranscodeInput): Promise<Result<TranscodedImage>> {
      // Defaulted here rather than at every call site, so an existing caller that never heard of
      // profiles keeps the evidence envelope it was written against (TURF-049).
      const profile = input.profile ?? EVIDENCE_PROFILE
      const loaded = await loadSharp()
      if (!loaded.ok) return loaded
      const sharp = loaded.data

      // HEIC IS CHECKED SEPARATELY FROM THE REST, because it is separately absent.
      //
      // libvips is built with HEIF support optional, and it is frequently compiled WITHOUT the
      // HEVC decoder for patent-licensing reasons. Verified in this environment: libvips 8.18.3
      // reports `heif` input for `.avif` only — an iPhone HEIC will NOT decode here. The
      // sniffer accepts HEIC (§ 4.1's allow-list names it), so without this check an iPhone
      // upload would reach the decoder and fail with an opaque libvips error that reads like a
      // corrupt file. It is not corrupt; we cannot read it. Saying so is the difference between
      // a crew retaking a photo pointlessly and a crew turning off HEIC in Settings.
      if (input.sourceType === 'image/heic' && !supportsHeicInput(sharp)) {
        return err({
          code: TRANSCODE_ERROR_CODES.unavailable,
          message:
            'This server cannot read HEIC photos. On iPhone, set Camera → Formats to ' +
            '"Most Compatible" and retake, or share the photo as JPEG.',
        })
      }

      try {
        const pipeline = sharp(input.bytes, {
          // The decompression-bomb guard (see MAX_INPUT_PIXELS). sharp's own default is 268MP,
          // which is far too generous for a phone photo and would let a ~40KB crafted PNG
          // allocate gigabytes.
          limitInputPixels: MAX_INPUT_PIXELS,
          // Refuse to work on a partial buffer. The default is lenient and would happily
          // produce a half-grey image from a truncated upload, storing a damaged photo as valid
          // evidence — the one outcome this whole feature exists to prevent.
          failOn: 'truncated',
        })

        const output = await pipeline
          // `withoutEnlargement`: a small photo is left at its own size rather than upscaled,
          // which would add bytes and no information.
          .resize({
            width: profile.maxLongEdgePx,
            height: profile.maxLongEdgePx,
            fit: 'inside',
            withoutEnlargement: true,
          })
          // ROTATE BEFORE STRIPPING METADATA. A phone writes the photo in sensor orientation
          // and records "turn this 90°" in the EXIF Orientation tag. Strip the tag without
          // baking the rotation in and every portrait photo is stored sideways forever. Calling
          // `.rotate()` with no argument applies the EXIF orientation to the PIXELS, so the
          // upright image survives the metadata we are required to discard.
          .rotate()
          .jpeg({
            quality: profile.quality,
            // Progressive: the first scan renders early over a truck's cell connection.
            progressive: true,
            mozjpeg: true,
          })
          // NO `.withMetadata()`, AND THAT ABSENCE IS THE § 4.5 CONTROL. sharp's default is to
          // drop the metadata block entirely — EXIF, GPS, maker notes, device serial, embedded
          // thumbnail, ICC. Calling `.withMetadata()` would COPY GPS coordinates from the input
          // into the stored object, which for a photo of a customer's house means we would be
          // storing the exact location of their home in the image file. The timestamp we
          // legitimately want was already read into `photos.taken_at` before this call.
          // Asserted on the OUTPUT BYTES by test, not by inspecting this chain.
          .toBuffer({ resolveWithObject: true })

        return ok({
          // A fresh Uint8Array over exactly the written bytes. `PutObjectInput.body` is pinned
          // to `Uint8Array<ArrayBuffer>` (see ./types.ts) and a Node Buffer's underlying
          // ArrayBuffer may be a shared pool slab, so copying here is what makes the type
          // honest rather than asserted.
          bytes: new Uint8Array(output.data.buffer.slice(output.data.byteOffset, output.data.byteOffset + output.data.byteLength)) as Uint8Array<ArrayBuffer>,
          contentType: OUTPUT_CONTENT_TYPE,
          width: output.info.width,
          height: output.info.height,
        })
      } catch (cause) {
        // A decode failure is the EXPECTED outcome for a file that passed the magic-byte sniff
        // but is not really an image — a crafted 3-byte JPEG header on a shell script, or a
        // photo truncated by a dropped connection. It is a `Result`, not a throw, and it is
        // deliberately NOT reported as "pipeline unavailable": one means retry later, the other
        // means this file will never work.
        console.error('[transcoder:sharp] transcode failed', cause)
        return err({
          code: TRANSCODE_ERROR_CODES.undecodable,
          message: 'That image could not be read. Please retake the photo.',
        })
      }
    },
  }
}

function supportsHeicInput(sharp: SharpModule): boolean {
  const heif = sharp.format.heif
  if (!heif?.input?.buffer) return false
  // The suffix list is how libvips reports which HEIF flavours it actually decodes. An
  // AVIF-only build lists `.avif` and cannot open an iPhone `.heic`.
  const suffixes = heif.input.fileSuffix ?? []
  return suffixes.some((suffix) => suffix === '.heic' || suffix === '.heif')
}
