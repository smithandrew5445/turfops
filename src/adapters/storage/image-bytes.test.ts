import { describe, expect, it } from 'vitest'

import {
  containsExifGpsBlock,
  instantFromWallClock,
  interpretExifTimestamp,
  readExifDateTimeOriginal,
  sniffImageType,
} from './image-bytes'

// Tests for the magic-byte sniffer and the EXIF reader (TURF-022, security-baseline § 4.1 and
// § 4.5).
//
// EVERY FIXTURE IS BUILT BYTE BY BYTE rather than read from a file, and that is the point of this
// suite. A committed `.jpg` fixture would test that the sniffer agrees with whatever a camera
// happened to write; a handcrafted buffer tests the exact adversarial cases — a PHP script wearing
// a JPEG header, a RIFF that is really a WAV, an MP4 whose container is indistinguishable from a
// HEIC except by brand. Those are the inputs this control exists for, and none of them is
// something you can obtain by taking a photo.

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values)
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0))
}

const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0]
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

describe('sniffImageType', () => {
  it('identifies a JPEG by its SOI marker', () => {
    expect(sniffImageType(bytes(...JPEG_HEADER, 0x00, 0x10))).toBe('image/jpeg')
  })

  it('identifies a PNG by its full 8-byte signature', () => {
    expect(sniffImageType(bytes(...PNG_HEADER, 0x00, 0x00))).toBe('image/png')
  })

  it('identifies a WebP by RIFF plus the WEBP form type', () => {
    const webp = bytes(...ascii('RIFF'), 0x24, 0x00, 0x00, 0x00, ...ascii('WEBPVP8 '))
    expect(sniffImageType(webp)).toBe('image/webp')
  })

  it('identifies a HEIC by its ftyp brand', () => {
    const heic = bytes(0x00, 0x00, 0x00, 0x18, ...ascii('ftyp'), ...ascii('heic'), 0x00, 0x00)
    expect(sniffImageType(heic)).toBe('image/heic')
  })

  // THE CORE SECURITY ASSERTION OF § 4.1. This buffer is a shell script. Give it the name
  // `driveway.jpg` and a `Content-Type: image/jpeg` header — both of which a client controls
  // completely — and every extension-based or header-based check in the world accepts it. The
  // sniffer looks at the bytes and refuses.
  it('rejects a script that a client would declare as an image', () => {
    const script = bytes(...ascii('<?php system($_GET["c"]); ?>'))
    expect(sniffImageType(script)).toBeNull()
  })

  it('rejects a PDF, an ELF binary and an HTML document', () => {
    expect(sniffImageType(bytes(...ascii('%PDF-1.7')))).toBeNull()
    expect(sniffImageType(bytes(0x7f, ...ascii('ELF'), 0x02, 0x01, 0x01))).toBeNull()
    expect(sniffImageType(bytes(...ascii('<!DOCTYPE html><script>')))).toBeNull()
  })

  // A bare RIFF container is also how a WAV file starts, so accepting RIFF alone would let an
  // audio file — or anything wearing a RIFF header — through as an image.
  it('rejects a RIFF container that is not WEBP', () => {
    const wav = bytes(...ascii('RIFF'), 0x24, 0x00, 0x00, 0x00, ...ascii('WAVEfmt '))
    expect(sniffImageType(wav)).toBeNull()
  })

  // HEIC and MP4 share the ISO-BMFF container: the `ftyp` box is in the same place and only the
  // BRAND distinguishes a still photo from a video. Accepting any `ftyp` would make this endpoint
  // a video upload service on a storage budget of a few dollars a month.
  it('rejects an MP4, which shares the HEIC container and differs only by brand', () => {
    const mp4 = bytes(0x00, 0x00, 0x00, 0x18, ...ascii('ftyp'), ...ascii('isom'), 0x00, 0x00)
    expect(sniffImageType(mp4)).toBeNull()
  })

  // A PNG signature includes a CRLF and an LF specifically so that a file mangled by a text-mode
  // transfer fails to validate. Honouring that means we do not store a corrupt PNG as evidence.
  it('rejects a PNG whose signature has been altered', () => {
    const mangled = bytes(0x89, 0x50, 0x4e, 0x47, 0x0a, 0x0a, 0x1a, 0x0a, 0x00)
    expect(sniffImageType(mangled)).toBeNull()
  })

  it('rejects an empty buffer and a buffer too short to identify', () => {
    expect(sniffImageType(bytes())).toBeNull()
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull()
  })

  // The GIF case is deliberate rather than incidental: GIF is a real image format that this app
  // does not accept, because the allow-list in § 4.1 names four types and GIF is not one of them.
  // An allow-list that quietly grew a fifth member would be a different security posture.
  it('rejects a GIF, which is a real image but not on the allow-list', () => {
    expect(sniffImageType(bytes(...ascii('GIF89a'), 0x01, 0x00))).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// EXIF
// ---------------------------------------------------------------------------

/**
 * Build a minimal JPEG carrying an APP1/Exif segment with DateTimeOriginal, and optionally a
 * GPSInfo pointer tag.
 *
 * Hand-assembling TIFF is tedious, and it is the only way to test this honestly: the parser walks
 * a binary layout, so the test has to produce that layout. Big-endian ('MM') because it is the
 * less-common branch and therefore the one more likely to be wrong.
 */
function jpegWithExif(options: { dateTimeOriginal?: string; withGps?: boolean } = {}): Uint8Array {
  const date = options.dateTimeOriginal ?? '2026:01:14 06:12:03'
  const dateAscii = [...ascii(date), 0x00]

  const entries: number[][] = []
  // DateTimeOriginal (0x9003), ASCII, count, offset-to-value. Value is longer than 4 bytes so it
  // is stored at a pointer rather than inline.
  const VALUE_OFFSET = 8 + 2 + 12 * (options.withGps ? 2 : 1) + 4
  entries.push([0x90, 0x03, 0x00, 0x02, ...u32be(dateAscii.length), ...u32be(VALUE_OFFSET)])
  if (options.withGps) {
    // GPSInfo IFD pointer (0x8825). The pointer target is not built out — the test only asserts
    // that `containsExifGpsBlock` SEES the tag, which is what makes it a usable canary for
    // "metadata survived the re-encode".
    entries.push([0x88, 0x25, 0x00, 0x04, ...u32be(1), ...u32be(0)])
  }

  const tiff = [
    ...ascii('MM'),
    0x00,
    0x2a,
    ...u32be(8), // IFD0 at offset 8
    ...u16be(entries.length),
    ...entries.flat(),
    ...u32be(0), // no next IFD
    ...dateAscii,
  ]

  const app1Payload = [...ascii('Exif'), 0x00, 0x00, ...tiff]
  const app1Length = app1Payload.length + 2

  return bytes(
    0xff,
    0xd8,
    0xff,
    0xe1,
    ...u16be(app1Length),
    ...app1Payload,
    0xff,
    0xda, // SOS — image data would follow
    0x00,
    0x08,
  )
}

function u16be(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff]
}

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

describe('readExifDateTimeOriginal', () => {
  // THE § 4.5 PRESERVE HALF. For snow work this timestamp IS the liability defence — when a
  // homeowner claims a 6am fall, "the walk was cleared at 06:12" is the answer, and it has to come
  // out of the file rather than from a request body a client could set.
  it('reads DateTimeOriginal out of a JPEG APP1 segment', () => {
    expect(readExifDateTimeOriginal(jpegWithExif())).toBe('2026-01-14T06:12:03')
  })

  it('returns null for a JPEG with no EXIF segment, which is the common case', () => {
    // A share sheet, a messaging app, or an Android gallery all strip this. `photos.taken_at` is
    // nullable precisely for that, so a missing timestamp is not an error.
    expect(readExifDateTimeOriginal(bytes(...JPEG_HEADER, 0x00, 0x10, 0xff, 0xda))).toBeNull()
  })

  it('returns null for a non-JPEG rather than guessing', () => {
    expect(readExifDateTimeOriginal(bytes(...PNG_HEADER, 0x00))).toBeNull()
  })

  // The parser walks attacker-controlled binary. It must never throw — a throw here would take
  // out the upload of a photo whose bytes are otherwise perfectly good.
  it('returns null rather than throwing on a truncated or corrupt EXIF block', () => {
    const full = jpegWithExif()
    for (const cut of [6, 12, 20, 30, full.length - 1]) {
      expect(() => readExifDateTimeOriginal(full.slice(0, cut))).not.toThrow()
    }
    // A segment claiming an absurd length must terminate the walk, not spin.
    const badLength = bytes(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, ...ascii('Exif'), 0x00, 0x00)
    expect(readExifDateTimeOriginal(badLength)).toBeNull()
  })
})

describe('interpretExifTimestamp', () => {
  it('accepts the EXIF colon-separated form and the dashed variant', () => {
    expect(interpretExifTimestamp('2026:01:14 06:12:03')).toBe('2026-01-14T06:12:03')
    expect(interpretExifTimestamp('2026-01-14T06:12:03')).toBe('2026-01-14T06:12:03')
  })

  // Several cameras write an all-zero date to mean "unset". Read literally it dates a photo to
  // the year zero, which would sort it above every real record in the evidence thread forever.
  it('rejects the all-zero date that cameras use for "unset"', () => {
    expect(interpretExifTimestamp('0000:00:00 00:00:00')).toBeNull()
    expect(interpretExifTimestamp('2026:00:14 06:12:03')).toBeNull()
    expect(interpretExifTimestamp('2026:01:00 06:12:03')).toBeNull()
  })

  it('rejects out-of-range components and unparseable text', () => {
    expect(interpretExifTimestamp('2026:13:14 06:12:03')).toBeNull()
    expect(interpretExifTimestamp('2026:01:14 25:12:03')).toBeNull()
    expect(interpretExifTimestamp('not a date')).toBeNull()
    expect(interpretExifTimestamp('')).toBeNull()
  })
})

describe('instantFromWallClock', () => {
  // THE CORRECTNESS CASE THAT MATTERS, and the one a naive implementation gets wrong. EXIF
  // DateTimeOriginal has NO timezone offset — it is the camera's wall clock. Reading it as UTC (the
  // tempting `new Date(s + 'Z')`) would file a 6:12am snow-clearing photo at 1:12am Eastern. A
  // liability timestamp five hours wrong is worse than no timestamp, because it looks authoritative
  // and it contradicts the crew's own account of when they were there.
  it('interprets a winter wall clock in the business zone, not as UTC', () => {
    const instant = instantFromWallClock('2026-01-14T06:12:03', 'America/New_York')
    // EST is UTC-5, so 06:12 local is 11:12 UTC.
    expect(instant?.toISOString()).toBe('2026-01-14T11:12:03.000Z')
  })

  it('applies daylight saving for a summer wall clock', () => {
    const instant = instantFromWallClock('2026-07-14T06:12:03', 'America/New_York')
    // EDT is UTC-4.
    expect(instant?.toISOString()).toBe('2026-07-14T10:12:03.000Z')
  })

  it('returns null for an unparseable wall clock', () => {
    expect(instantFromWallClock('nonsense', 'America/New_York')).toBeNull()
  })
})

describe('containsExifGpsBlock', () => {
  // THIS IS THE CANARY FOR § 4.5's STRIP HALF, and the reason it exists as a function rather than
  // as a mock assertion. The requirement is not "we passed a flag to the encoder" — it is "the
  // stored object does not carry the coordinates of a customer's house". Only an assertion on the
  // output bytes proves that, and it keeps proving it if the image library changes its defaults.
  it('detects a GPSInfo pointer tag', () => {
    expect(containsExifGpsBlock(jpegWithExif({ withGps: true }))).toBe(true)
  })

  it('reports no GPS block on a JPEG carrying only a timestamp', () => {
    expect(containsExifGpsBlock(jpegWithExif({ withGps: false }))).toBe(false)
  })

  it('reports no GPS block on a bare buffer', () => {
    expect(containsExifGpsBlock(bytes(...JPEG_HEADER, 0x00, 0x10))).toBe(false)
  })
})
