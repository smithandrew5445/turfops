import { describe, expect, it } from 'vitest'

import { escapeXml, hueFor, PLACEHOLDER_BANNER } from './placeholder'
import { createSharpPlaceholderRenderer } from './sharp-placeholder'

// TURF-044. These run against the real sharp binding — the same one the upload path uses — because
// the thing worth asserting is that BYTES COME OUT, and a mocked renderer would assert only that we
// called our own mock. That is the recurring defect class this project keeps rediscovering.

const renderer = createSharpPlaceholderRenderer()

const request = {
  caption: 'East entrance and ADA spaces, 6:18am — ahead of the 6:30 contract time',
  storageKey: 'visits/2026/01/14/westfield-city-hall/east-entrance-0618.jpg',
  seedKey: 'visits/2026/01/14/westfield-city-hall/east-entrance-0618.jpg',
}

describe('hueFor', () => {
  it('is stable across calls, because the bytes are stored', () => {
    expect(hueFor('a/b/c.jpg')).toBe(hueFor('a/b/c.jpg'))
  })

  it('stays in range for every seeded key shape', () => {
    for (const key of ['', 'a', request.storageKey, 'x'.repeat(500)]) {
      const hue = hueFor(key)
      expect(hue).toBeGreaterThanOrEqual(0)
      expect(hue).toBeLessThan(360)
    }
  })

  it('separates different keys, so a property page is not one flat colour', () => {
    const hues = new Set(
      ['lot-cleared.jpg', 'walk-sanded.jpg', 'fence-line.jpg', 'pool-surround.jpg'].map(hueFor),
    )
    expect(hues.size).toBe(4)
  })
})

describe('escapeXml', () => {
  it('escapes the characters that would make the SVG unparseable', () => {
    // '40+ posts trimmed by hand' is a real seeded caption; an '&' in one is one edit away.
    expect(escapeXml('Ridgeline & Bexley <lot> "north"')).toBe(
      'Ridgeline &amp; Bexley &lt;lot&gt; &quot;north&quot;',
    )
  })

  it('escapes the ampersand first, so an escape is not double-escaped', () => {
    // Order matters: replacing '<' before '&' turns '&lt;' into '&amp;lt;'.
    expect(escapeXml('a<b')).toBe('a&lt;b')
  })
})

describe('createSharpPlaceholderRenderer', () => {
  it('renders a JPEG at the declared size', async () => {
    const result = await renderer.render(request)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.data.contentType).toBe('image/jpeg')
    expect(result.data.width).toBe(1280)
    expect(result.data.height).toBe(960)
    // SOI marker. Proves an actual JPEG rather than a buffer of the SVG source.
    expect([...result.data.bytes.slice(0, 2)]).toEqual([0xff, 0xd8])
  })

  it('is deterministic, which is what makes the seed idempotent', async () => {
    const first = await renderer.render(request)
    const second = await renderer.render(request)
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    // Byte-identical, not merely the same size: the seed skips an existing key, but a re-upload
    // must not change the object either.
    expect(Buffer.from(second.data.bytes).equals(Buffer.from(first.data.bytes))).toBe(true)
  })

  it('stays small enough to be free on a hobby bucket', async () => {
    const result = await renderer.render(request)
    if (!result.ok) throw new Error(result.error.message)
    // A flat-colour render compresses hard. The real cap that matters is the ~300KB target for a
    // transcoded phone photo (./transcoder.ts); a placeholder exceeding it would mean the SVG is
    // rendering noise rather than stripes.
    expect(result.data.bytes.byteLength).toBeLessThan(300_000)
  })

  it('survives a caption containing XML metacharacters', async () => {
    // The failure this prevents is not a security one — the captions are ours. It is a malformed
    // SVG whose parse error reads exactly like a broken native install.
    const result = await renderer.render({
      ...request,
      caption: 'Trimmed <40+ posts> by hand & sanded "north" walk',
    })
    expect(result.ok).toBe(true)
  })

  it('renders an empty caption rather than failing', async () => {
    // `photos.caption` is nullable. The seed substitutes a default, but the renderer must not
    // depend on the caller having done so.
    const result = await renderer.render({ ...request, caption: '', storageKey: 'a/b.jpg', seedKey: 'a/b.jpg' })
    expect(result.ok).toBe(true)
  })

  it('does not embed metadata, matching the upload path', async () => {
    const result = await renderer.render(request)
    if (!result.ok) throw new Error(result.error.message)
    const bytes = Buffer.from(result.data.bytes)
    // No EXIF APP1 segment. There is nothing sensitive in a synthetic image, but a seeded object
    // that differed from an uploaded one in its metadata block would make the demo's read path
    // unrepresentative of production, which is the whole reason it goes through the same store.
    expect(bytes.includes(Buffer.from('Exif'))).toBe(false)
  })

  it('states on the image that it is not a real service photo', () => {
    // Asserted on the CONSTANT, not on pixels — the guarantee is that the banner text exists and is
    // unambiguous, which is a TURF-044 acceptance criterion. A convincing synthetic photo attached
    // to a timestamped snow visit would make the demo dishonest rather than unfinished.
    expect(PLACEHOLDER_BANNER).toMatch(/NOT A REAL SERVICE PHOTO/)
  })
})
