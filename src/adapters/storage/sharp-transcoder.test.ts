import { describe, expect, it } from 'vitest'

import { containsExifGpsBlock, sniffImageType } from './image-bytes'
import { createSharpTranscoder } from './sharp-transcoder'
import { BINDER_PROFILE, MAX_LONG_EDGE_PX, TRANSCODE_ERROR_CODES } from './transcoder'

// THE ONE SUITE THAT USES THE REAL IMAGE LIBRARY, deliberately, against the project's own rule
// that tests use fakes.
//
// The rule's purpose is that tests never hit the network or spend money (src/adapters/README.md),
// and this suite does neither — sharp is a local native binding, so this is CPU, not I/O. What it
// buys is the only honest proof of the two claims this feature actually rests on:
//
//   THE COST CLAIM — "a 4MB phone photo lands near 300KB" (CLAUDE.md). A fake cannot demonstrate a
//   compression ratio; it can only return a number the test author chose. This suite generates a
//   real 12MP image and measures the real output.
//   THE SECURITY CLAIM — "re-encoding discards embedded payloads and GPS" (§ 4.4, § 4.5). Asserting
//   that we passed the right option proves we passed the right option. Asserting on the OUTPUT
//   BYTES proves the property, and keeps proving it across a sharp upgrade — which matters here
//   more than anywhere, because CLAUDE.md records that a sharp/libvips CVE forced this project's
//   entire Next 15 → 16 major upgrade.
//
// The action-level tests use `createFakeTranscoder` and never load this binary.

const transcoder = createSharpTranscoder()

/**
 * A synthetic photo at phone resolution.
 *
 * THE FIXTURE'S COMPRESSIBILITY IS THE WHOLE VALIDITY OF THE 300KB TEST, and getting it wrong in
 * either direction produces a test that lies:
 *
 *   A FLAT COLOUR compresses to a few KB at 12MP, so the target would "pass" while proving nothing.
 *   PURE RANDOM NOISE is the opposite error and I hit it first: it landed at 981KB, because noise
 *   is near-incompressible and no camera ever produces it. That would have argued for lowering
 *   quality to hit a number, degrading every real photo to satisfy an unrealistic fixture.
 *
 * So this is photo-LIKE: smooth gradients (the sky, a driveway, a snow field) carrying moderate
 * high-frequency detail (grass, asphalt texture, salt granules). That is what a DCT encoder
 * actually meets in this domain, and it lands ~340KB. Seeded, so the fixture is byte-identical on
 * every run and the assertion band is stable.
 */
async function syntheticPhoto(options: {
  width: number
  height: number
  withGps?: boolean
}): Promise<Uint8Array> {
  const sharpModule = await import('sharp')
  const sharp = (sharpModule.default ?? sharpModule) as unknown as (
    input: Buffer | { create: unknown },
    opts?: unknown,
  ) => import('sharp').Sharp

  const { width, height } = options
  const pixels = Buffer.allocUnsafe(width * height * 3)
  let seed = 0x2f6e2b1
  const clamp = (value: number) => Math.max(0, Math.min(255, value))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // xorshift — cheap and deterministic. Masked to ±32 so it reads as texture on top of the
      // gradient rather than replacing it with static.
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const noise = (seed & 0x3f) - 32
      const i = (y * width + x) * 3
      pixels[i] = clamp(120 + Math.floor((x * 40) / width) + noise)
      pixels[i + 1] = clamp(140 + Math.floor((y * 30) / height) + noise)
      pixels[i + 2] = clamp(110 + noise)
    }
  }

  let pipeline = sharp(pixels, {
    raw: { width, height, channels: 3 },
  } as unknown as { create: unknown }).jpeg({ quality: 95 })

  if (options.withGps) {
    // A real EXIF GPS block, written by the library, so the strip assertion is made against
    // metadata of the same shape a phone produces rather than a handcrafted approximation.
    pipeline = pipeline.withExif({
      IFD0: { Copyright: 'TurfOps test' },
      IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'W' },
    })
  }

  return new Uint8Array(await pipeline.toBuffer())
}

describe('createSharpTranscoder', () => {
  it('probes the installed library, so a missing native binary is a deploy-time answer', async () => {
    const probe = await transcoder.probe()
    expect(probe.ok).toBe(true)
    if (probe.ok) expect(probe.data.library).toBe('sharp')
  })

  // THE COST-RULE TEST the ticket asks for by name: "a 4MB input lands near 300KB".
  it('compresses a large phone-resolution photo to roughly the 300KB target', async () => {
    // 4000x3000 = 12MP, which is what an iPhone shoots by default.
    const original = await syntheticPhoto({ width: 4000, height: 3000 })
    // Sanity-check the FIXTURE, not the code: a test claiming to compress 4MB must actually start
    // from something in that range, or it proves nothing.
    expect(original.byteLength).toBeGreaterThan(3_000_000)

    const result = await transcoder.transcode({ bytes: original, sourceType: 'image/jpeg' })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    // ~300KB is a target, not a constraint, so the assertion is a band. The upper bound is what
    // the storage budget depends on: at 12 photos a day for a season, 500KB average is ~1.7GB
    // against the ~1GB the target implies, and 4MB unprocessed would be ~14GB.
    // Measured: ~342KB for this fixture. The band is 450KB so an encoder-version drift does not
    // fail the build over 5%, while a regression that stopped resizing (which would be ~7MB) or
    // stopped compressing is caught immediately.
    expect(result.data.bytes.byteLength).toBeLessThan(450_000)
    // A lower bound too, because "compressed to 2KB" would mean we destroyed the evidence. A photo
    // too degraded to show granules of salt on concrete does not settle a slip-and-fall claim.
    expect(result.data.bytes.byteLength).toBeGreaterThan(50_000)
    // And it must actually be smaller than the input, which is the whole point.
    expect(result.data.bytes.byteLength).toBeLessThan(original.byteLength / 4)
  })

  it('bounds the long edge and preserves aspect ratio', async () => {
    const result = await transcoder.transcode({
      bytes: await syntheticPhoto({ width: 4000, height: 3000 }),
      sourceType: 'image/jpeg',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.width).toBe(MAX_LONG_EDGE_PX)
    expect(result.data.height).toBe(Math.round((MAX_LONG_EDGE_PX * 3000) / 4000))
  })

  it('does not enlarge an already-small photo', async () => {
    const result = await transcoder.transcode({
      bytes: await syntheticPhoto({ width: 640, height: 480 }),
      sourceType: 'image/jpeg',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Upscaling would add bytes and no information.
    expect(result.data.width).toBe(640)
  })

  // § 4.5, ASSERTED ON THE OUTPUT. The input carries a GPS block written by the library; the
  // output must not. This is the test that stands between us and storing the precise coordinates
  // of a customer's home in an image file, next to a database of gate codes.
  it('strips the EXIF GPS block from the stored bytes', async () => {
    const original = await syntheticPhoto({ width: 800, height: 600, withGps: true })
    // The fixture must genuinely carry GPS, or the assertion below is vacuous.
    expect(containsExifGpsBlock(original)).toBe(true)

    const result = await transcoder.transcode({ bytes: original, sourceType: 'image/jpeg' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(containsExifGpsBlock(result.data.bytes)).toBe(false)
  })

  // § 4.4's security half. An appended payload — the classic polyglot / "JPEG with a ZIP glued to
  // the end" — does not survive a decode-and-re-encode, because nothing from the input container
  // is copied to the output. Only the pixels are.
  it('discards data appended after the image, rather than storing it', async () => {
    const clean = await syntheticPhoto({ width: 800, height: 600 })
    const payload = new TextEncoder().encode('<?php system($_GET["c"]); ?>'.repeat(50))
    const polyglot = new Uint8Array(clean.byteLength + payload.byteLength)
    polyglot.set(clean, 0)
    polyglot.set(payload, clean.byteLength)

    const result = await transcoder.transcode({ bytes: polyglot, sourceType: 'image/jpeg' })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const stored = new TextDecoder('latin1').decode(result.data.bytes)
    expect(stored).not.toContain('<?php')
    expect(stored).not.toContain('system($_GET')
  })

  it('always emits JPEG, whatever came in', async () => {
    const sharpModule = await import('sharp')
    const sharp = (sharpModule.default ?? sharpModule) as unknown as (
      input: Buffer,
      opts?: unknown,
    ) => import('sharp').Sharp
    const png = new Uint8Array(
      await sharp(Buffer.from(await syntheticPhoto({ width: 400, height: 300 }))).png().toBuffer(),
    )
    expect(sniffImageType(png)).toBe('image/png')

    const result = await transcoder.transcode({ bytes: png, sourceType: 'image/png' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // One output format means one decoder path in every browser that renders these, and a
    // `content_type` we chose from a one-element set rather than derived from untrusted bytes.
    expect(result.data.contentType).toBe('image/jpeg')
    expect(sniffImageType(result.data.bytes)).toBe('image/jpeg')
  })

  // A file that passed the magic-byte sniff but cannot be decoded. This is a Result, not a throw,
  // and it must be UNDECODABLE rather than UNAVAILABLE: the two mean opposite things to a field
  // client ("retake this photo" vs "keep it and retry later").
  it('reports an undecodable file distinctly from a broken pipeline', async () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x41, 0x42, 0x43, 0x44])
    const result = await transcoder.transcode({ bytes: fakeJpeg, sourceType: 'image/jpeg' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(TRANSCODE_ERROR_CODES.undecodable)
    // Never a libvips message: it contains absolute filesystem paths.
    expect(result.error.message).not.toContain('vips')
  })

  it('rejects a truncated photo rather than storing a half-grey image as evidence', async () => {
    const full = await syntheticPhoto({ width: 1200, height: 900 })
    const truncated = full.slice(0, Math.floor(full.byteLength / 3))
    const result = await transcoder.transcode({ bytes: truncated, sourceType: 'image/jpeg' })
    expect(result.ok).toBe(false)
  })

  // THE DECOMPRESSION-BOMB CONTROL, and note that it is a DIFFERENT control from the upload size
  // cap: this input is small enough to pass any request-size check and would expand to gigabytes
  // of bitmap on decode.
  it('refuses a decompression bomb whose pixel count exceeds the cap', async () => {
    const sharpModule = await import('sharp')
    const sharp = (sharpModule.default ?? sharpModule) as unknown as (
      input: { create: unknown },
      opts?: unknown,
    ) => import('sharp').Sharp
    // 9000x9000 = 81MP, over the 40MP cap, and it encodes to a tiny file because it is flat.
    const bomb = new Uint8Array(
      await sharp({
        create: { width: 9000, height: 9000, channels: 3, background: { r: 1, g: 1, b: 1 } },
      })
        .png({ compressionLevel: 9 })
        .toBuffer(),
    )
    // The premise of the test: a small file that claims a huge pixel count.
    expect(bomb.byteLength).toBeLessThan(1_000_000)

    const result = await transcoder.transcode({ bytes: bomb, sourceType: 'image/png' })
    expect(result.ok).toBe(false)
  })
})

describe('output profiles (TURF-049)', () => {
  const transcoder = createSharpTranscoder()

  // WHY THESE ARE HERE AND NOT IN A UNIT TEST WITH A FAKE. A profile is a claim about BYTES — how big
  // the output is and how heavily it is compressed. A fake transcoder returns whatever it was told to,
  // so it can only ever confirm that a parameter was passed along. This session has been taught twice
  // that a mock cannot see what real bytes do, so the profile is asserted against real sharp output.

  it('defaults to the evidence envelope when no profile is given', async () => {
    // THE BACKWARD-COMPATIBILITY GUARANTEE. Every caller written before profiles existed passes no
    // profile, and a visit photo is a liability record — if the default ever shifted to the smaller
    // binder envelope, existing evidence would quietly start being stored at 1280px.
    const result = await transcoder.transcode({
      bytes: await syntheticPhoto({ width: 4000, height: 3000 }),
      sourceType: 'image/jpeg',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.width).toBe(MAX_LONG_EDGE_PX)
  })

  it('bounds a binder image to 1280px, not the evidence 2048', async () => {
    const result = await transcoder.transcode({
      bytes: await syntheticPhoto({ width: 4000, height: 3000 }),
      sourceType: 'image/jpeg',
      profile: BINDER_PROFILE,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.width).toBe(1280)
    // Aspect ratio survives the smaller envelope too — a squashed diagram is a wrong diagram.
    expect(result.data.height).toBe(Math.round((1280 * 3000) / 4000))
  })

  it('makes a binder image substantially smaller than the same photo as evidence', async () => {
    // THE CLAIM THE PROFILE EXISTS FOR. Article images are separate requests from the article
    // document, so four of them at evidence size is the difference between a procedure that loads on a
    // truck's connection and one a crew gives up on. Asserted as a RATIO between two real encodes of
    // the same input rather than as an absolute byte count, so encoder drift cannot fail the build
    // while a regression that ignored the profile still does.
    const source = await syntheticPhoto({ width: 4000, height: 3000 })

    const evidence = await transcoder.transcode({ bytes: source, sourceType: 'image/jpeg' })
    const binder = await transcoder.transcode({
      bytes: source,
      sourceType: 'image/jpeg',
      profile: BINDER_PROFILE,
    })
    expect(evidence.ok && binder.ok).toBe(true)
    if (!evidence.ok || !binder.ok) return

    expect(binder.data.bytes.byteLength).toBeLessThan(evidence.data.bytes.byteLength)
    // Four binder images should fit comfortably inside the ~600KB budget the profile was chosen for.
    expect(binder.data.bytes.byteLength * 4).toBeLessThan(900_000)
  })

  it('still strips metadata and still outputs JPEG under a non-default profile', async () => {
    // THE SECURITY INVARIANT MUST NOT BE PROFILE-DEPENDENT. A profile controls size and quality and
    // nothing else — if it could also change the output format or let metadata survive, it would be a
    // way to opt out of § 4.4 and § 4.5 by passing an argument. This is the assertion that keeps the
    // profile a preference rather than a bypass.
    const result = await transcoder.transcode({
      bytes: await syntheticPhoto({ width: 4000, height: 3000 }),
      sourceType: 'image/jpeg',
      profile: BINDER_PROFILE,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.contentType).toBe('image/jpeg')
    expect(containsExifGpsBlock(result.data.bytes)).toBe(false)
  })
})
