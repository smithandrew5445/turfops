// WHAT THE BYTES ACTUALLY ARE — magic-byte sniffing and EXIF reading, with no dependencies.
//
// docs/security-baseline.md § 4.1: "`.jpg` is a claim by the client, not a fact." The
// `Content-Type` on a multipart part and the filename extension are both attacker-controlled
// strings; the only trustworthy statement about an upload is what its first bytes say. So this
// module never looks at a name or a header. It takes bytes and returns a type.
//
// WHY THIS IS A SEPARATE FILE FROM THE TRANSCODER, and why it has no `sharp` import:
//
//   1. The transcoder is the part that needs a native binary. This part is arithmetic on a
//      `Uint8Array`, so it runs anywhere, is trivially unit-testable against a handcrafted
//      buffer, and — the point — it STILL RUNS when the image library is unavailable. Sniffing
//      is the control that must never be skippable, so it must not share a failure mode with
//      the control that can be.
//   2. It keeps the vendor boundary honest. `sharp` reports a format too, and using that would
//      have made "what type is this" a question only answerable by the dependency we are
//      required to be able to swap (portability budget rule 5).
//
// EVERYTHING HERE IS PURE. No I/O, no clock, no `server-only` — a fixture-driven test needs it.

/** The types we will store. Deliberately the same allow-list as § 4.1 and `SAFE_EXTENSIONS`
 *  in ./types.ts — a divergence between them would mean a type that can be keyed but not
 *  accepted, or worse, accepted but not keyed. */
export const SNIFFABLE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const

export type SniffedImageType = (typeof SNIFFABLE_IMAGE_TYPES)[number]

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false
  return signature.every((byte, i) => bytes[offset + i] === byte)
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return ''
  let out = ''
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] ?? 0)
  return out
}

// The HEIC/HEIF brands a phone actually writes. `mif1` and `msf1` are the generic ISO-BMFF
// image brands; `heic`/`heix`/`hevc`/`hevx` are HEVC-coded stills. An iPhone writes `heic`.
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'])

/**
 * Identify an image from its leading bytes, or `null` for anything not on the allow-list.
 *
 * `null` covers three cases we deliberately do not distinguish: an unknown format, a
 * deliberately-disguised payload (a PHP script named `.jpg`), and a truncated upload. The
 * caller rejects all three identically, because telling an attacker WHICH of those they
 * achieved is free reconnaissance.
 */
export function sniffImageType(bytes: Uint8Array): SniffedImageType | null {
  // JPEG: SOI marker. Not checking the trailing EOI — a valid JPEG can be progressively
  // truncated, and the re-encode step is what actually proves decodability.
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'

  // PNG: the 8-byte signature, including the CRLF/LF pair that detects text-mode corruption.
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'

  // WebP: RIFF container with a WEBP form type. Both halves matter — a bare RIFF is also how
  // a WAV file starts.
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp'

  // HEIC: ISO-BMFF. The `ftyp` box is at offset 4 and the brand at 8. Note this is the same
  // container family as MP4 — the BRAND is the only thing separating a still photo from a
  // video, which is why we test it against a set rather than accepting any `ftyp`.
  if (ascii(bytes, 4, 4) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 4))) return 'image/heic'

  return null
}

// ---------------------------------------------------------------------------
// EXIF: read DateTimeOriginal, and prove GPS is gone
// ---------------------------------------------------------------------------

// § 4.5 makes two separate demands of EXIF, and they pull in opposite directions:
//
//   STRIP the metadata block — a retained GPS tag is the precise coordinate of a customer's
//   house, sitting in an image file next to a database of gate codes.
//   PRESERVE DateTimeOriginal into `photos.taken_at` — for snow work, WHEN the walk was
//   cleared is the entire liability defence. `uploaded_at` is not a substitute: an offline
//   crew uploads hours later.
//
// The resolution is ORDER: read the timestamp out of the original bytes into a column, then
// re-encode without metadata. The one field we want survives as structured data we control;
// everything else — GPS, device serial, thumbnail, maker notes — is discarded with the
// original buffer. There is no code path here that copies GPS anywhere.

const EXIF_TAG_DATE_TIME_ORIGINAL = 0x9003
const EXIF_TAG_EXIF_IFD_POINTER = 0x8769
const TIFF_TYPE_ASCII = 2

type Reader = {
  u16(offset: number): number
  u32(offset: number): number
}

function readerFor(bytes: Uint8Array, littleEndian: boolean): Reader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    u16: (offset) => view.getUint16(offset, littleEndian),
    u32: (offset) => view.getUint32(offset, littleEndian),
  }
}

/**
 * Parse `EXIF DateTimeOriginal` from a JPEG, as an instant.
 *
 * Returns null for anything unparseable, which is the common case and not an error: phone
 * photos routinely arrive stripped (a share sheet, a messaging app, or an Android gallery all
 * remove it), and `photos.taken_at` is nullable precisely for that. A crew photo with no EXIF
 * date is a photo whose `taken_at` we leave null rather than guess — see the note on
 * `interpretExifTimestamp` about why we do not silently substitute the upload time.
 *
 * Hand-rolled rather than `exif-reader`: this walks ~40 lines of a frozen 1998 binary layout
 * to extract ONE tag, and a dependency that parses ALL of an untrusted metadata block is
 * strictly more attack surface than one that looks for a single known offset. Anything it
 * cannot understand is null, so a malformed block degrades to "no timestamp" and never throws.
 */
export function readExifDateTimeOriginal(bytes: Uint8Array): string | null {
  // JPEG only. PNG/WebP/HEIC carry timestamps in other containers; for those we accept a null
  // `taken_at` rather than write three more parsers for a field the client also sends.
  if (!startsWith(bytes, [0xff, 0xd8, 0xff])) return null

  // Walk the JPEG marker segments looking for APP1/Exif. Bounded by the buffer length, so a
  // corrupt length field terminates the loop instead of spinning.
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null
    const marker = bytes[offset + 1] ?? 0
    // SOS: image data begins, no more metadata segments.
    if (marker === 0xda) return null
    const segmentLength = (((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>> 0
    if (segmentLength < 2) return null

    if (marker === 0xe1 && ascii(bytes, offset + 4, 4) === 'Exif') {
      const tiffStart = offset + 10
      return readTiffDateTimeOriginal(bytes, tiffStart)
    }
    offset += 2 + segmentLength
  }
  return null
}

function readTiffDateTimeOriginal(bytes: Uint8Array, tiffStart: number): string | null {
  if (tiffStart + 8 > bytes.length) return null
  const byteOrder = ascii(bytes, tiffStart, 2)
  if (byteOrder !== 'II' && byteOrder !== 'MM') return null
  const read = readerFor(bytes, byteOrder === 'II')

  const ifd0Offset = read.u32(tiffStart + 4)
  // DateTimeOriginal lives in the Exif sub-IFD, reached via a pointer tag in IFD0. Check both
  // IFDs: some encoders put a DateTime in IFD0 only, and 0x9003 in either is the same value.
  const direct = findAsciiTag(bytes, read, tiffStart, tiffStart + ifd0Offset, EXIF_TAG_DATE_TIME_ORIGINAL)
  if (direct !== null) return interpretExifTimestamp(direct)

  const exifIfd = findLongTag(bytes, read, tiffStart, tiffStart + ifd0Offset, EXIF_TAG_EXIF_IFD_POINTER)
  if (exifIfd === null) return null
  const inSubIfd = findAsciiTag(bytes, read, tiffStart, tiffStart + exifIfd, EXIF_TAG_DATE_TIME_ORIGINAL)
  return inSubIfd === null ? null : interpretExifTimestamp(inSubIfd)
}

type TagVisitor<T> = (type: number, count: number, valueOffset: number) => T | null

function eachTag<T>(
  bytes: Uint8Array,
  read: Reader,
  ifdOffset: number,
  wanted: number,
  visit: TagVisitor<T>,
): T | null {
  if (ifdOffset + 2 > bytes.length) return null
  const entryCount = read.u16(ifdOffset)
  // A corrupt count would otherwise walk off the buffer; 0xffff entries is already absurd.
  for (let i = 0; i < entryCount && i < 0xffff; i++) {
    const entry = ifdOffset + 2 + i * 12
    if (entry + 12 > bytes.length) return null
    if (read.u16(entry) !== wanted) continue
    return visit(read.u16(entry + 2), read.u32(entry + 4), entry + 8)
  }
  return null
}

function findAsciiTag(
  bytes: Uint8Array,
  read: Reader,
  tiffStart: number,
  ifdOffset: number,
  tag: number,
): string | null {
  return eachTag(bytes, read, ifdOffset, tag, (type, count, valueOffset) => {
    if (type !== TIFF_TYPE_ASCII || count === 0 || count > 64) return null
    // A value of 4 bytes or fewer is stored inline in the entry; anything longer is a pointer.
    const start = count <= 4 ? valueOffset : tiffStart + read.u32(valueOffset)
    if (start + count > bytes.length) return null
    return ascii(bytes, start, count).replace(/\0+$/, '')
  })
}

function findLongTag(
  bytes: Uint8Array,
  read: Reader,
  _tiffStart: number,
  ifdOffset: number,
  tag: number,
): number | null {
  return eachTag(bytes, read, ifdOffset, tag, (_type, _count, valueOffset) =>
    read.u32(valueOffset),
  )
}

/**
 * Turn `"2026:01:14 06:12:03"` into an ISO instant.
 *
 * THE HARD PART IS THE TIMEZONE, and it is a real correctness problem rather than a parsing
 * detail. EXIF `DateTimeOriginal` is **local wall-clock time with no offset** — the standard
 * simply does not record one (`OffsetTimeOriginal` exists but is widely unwritten). The column
 * is `timestamptz` (CLAUDE.md), so we must commit to an instant.
 *
 * We interpret it in `BUSINESS_TIME_ZONE`, and that is the right call here rather than a
 * cop-out: the camera is a crew phone in the service area, so its wall clock IS business-local.
 * Reading it as UTC instead — the tempting one-liner — would put a 6am snow-clearing photo at
 * 1am in the record, and a liability timestamp that is four or five hours wrong is worse than
 * no timestamp at all, because it looks authoritative.
 *
 * The conversion is done by the caller via `@/lib/datetime`; this function returns the naive
 * wall-clock string so this module stays pure and timezone policy stays in one place.
 */
export function interpretExifTimestamp(raw: string): string | null {
  // EXIF writes colons in the date. Some encoders write dashes; accept both.
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim())
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match

  // A zero date ("0000:00:00 00:00:00") is how several cameras write "unset". Treating it as a
  // real timestamp would date a photo to the year zero and sort it before every other record.
  if (year === '0000' || month === '00' || day === '00') return null

  const monthNum = Number(month)
  const dayNum = Number(day)
  if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) return null
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null

  return `${year}-${month}-${day}T${hour}:${minute}:${second}`
}

/**
 * Turn a naive wall-clock string into an instant, interpreting it in `timeZone`.
 *
 * The zone is a PARAMETER rather than a read of `BUSINESS_TIME_ZONE`, for two reasons: this
 * module stays pure and importable by a test with no environment, and timezone policy stays
 * owned by `@/lib/datetime` (docs/standards.md: timestamps are rendered through that file only).
 * The caller passes the business zone.
 *
 * THE ALGORITHM, because "parse a wall clock in a named zone" has no one-liner in JS. We guess
 * the instant by reading the string as UTC, ask `Intl` what wall clock that instant shows in the
 * target zone, and correct by the difference. One correction is exact everywhere except within
 * the DST gap/overlap, where a second pass converges — a photo taken during the 2am fall-back
 * hour is ambiguous by definition and we take the first of the two candidate instants.
 */
export function instantFromWallClock(wallClock: string, timeZone: string): Date | null {
  const asUtc = Date.parse(`${wallClock}Z`)
  if (Number.isNaN(asUtc)) return null

  // Fixed-point: we want the instant whose wall clock in `timeZone` equals the input. Read what
  // wall clock the current guess shows, and shift the guess by however far that overshot the
  // target. Converges in one pass off a UTC seed for every fixed offset, and in two across a DST
  // boundary; more passes cannot help, so it stops.
  let guess = asUtc
  for (let pass = 0; pass < 3; pass++) {
    const shown = Date.parse(`${wallClockInZone(new Date(guess), timeZone)}Z`)
    if (Number.isNaN(shown)) return null
    if (shown === asUtc) break
    guess -= shown - asUtc
  }
  return new Date(guess)
}

function wallClockInZone(instant: Date, timeZone: string): string {
  // en-CA + hourCycle h23 gives 'YYYY-MM-DD, HH:MM:SS' with no 12-hour or 24:00 edge case.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant)

  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`
}

/**
 * Does this buffer contain an EXIF GPS block? **A test helper for a security claim.**
 *
 * § 4.5's requirement is not "we called a library with a flag"; it is "the stored object does
 * not carry the customer's coordinates". Asserting the flag was passed proves the flag was
 * passed. Asserting on the OUTPUT BYTES proves the property, and keeps proving it if the
 * library changes its default or we swap it — which is exactly the kind of silent regression
 * that would go unnoticed until a photo bucket leaked.
 *
 * SCOPED TO THE APP1/Exif SEGMENT, NOT A SCAN OF THE WHOLE FILE — and that scoping is a bug fix,
 * not an optimisation. The first version scanned the leading 64KB for the tag bytes 0x8825 on the
 * reasoning that "a false positive is a test failure that gets investigated, so the bias is set
 * the safe way". That reasoning was wrong, and measurably so: compressed JPEG pixel data is
 * high-entropy, so a two-byte pattern occurs by chance roughly ten times in a 228KB output. The
 * false-positive rate was ~100%, which made the canary useless as a test AND — because it is also
 * wired into the upload action as a last-line check — would have rejected every single upload with
 * "photo processing is unavailable". A control that fails closed on all valid input is an outage.
 *
 * A GPS tag only MEANS anything inside the EXIF TIFF block, because that is the only place a
 * decoder looks for it. So we find the APP1/Exif segment, bound the search to its declared length,
 * and look for the tag there. Outside that segment the same two bytes are pixel data and carry no
 * coordinates. This is both correct and still an assertion about the OUTPUT BYTES rather than about
 * an option we passed.
 */
export function containsExifGpsBlock(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, [0xff, 0xd8, 0xff])) return false

  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return false
    const marker = bytes[offset + 1] ?? 0
    // SOS: pixel data begins. No metadata segment can follow, so nothing beyond here is EXIF.
    if (marker === 0xda) return false
    const segmentLength = (((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>> 0
    if (segmentLength < 2) return false

    if (marker === 0xe1 && ascii(bytes, offset + 4, 4) === 'Exif') {
      // Bounded by the segment's own declared length: the GPSInfo IFD pointer tag (0x8825) is only
      // a GPS reference if it appears inside this block.
      const start = offset + 10
      const end = Math.min(bytes.length, offset + 2 + segmentLength)
      const littleEndian = ascii(bytes, start, 2) === 'II'
      for (let i = start; i + 1 < end; i++) {
        const hit = littleEndian
          ? bytes[i] === 0x25 && bytes[i + 1] === 0x88
          : bytes[i] === 0x88 && bytes[i + 1] === 0x25
        if (hit) return true
      }
      return false
    }
    offset += 2 + segmentLength
  }
  return false
}
