// SYNTHETIC PLACEHOLDER IMAGES, FOR THE DEMO SEED ONLY (TURF-044).
//
// WHY THIS EXISTS. `src/db/seed/` writes rows into `photos` carrying a `storage_key`, and until
// this file it uploaded no bytes. Every signed URL on the deployed demo therefore returned
// `NoSuchKey` — 16 broken images on the screen a hiring manager is most likely to open, which
// reads as "the upload feature does not work" when in fact it does and is tested.
//
// WHY IT IS AN INTERFACE RATHER THAN A FUNCTION IN THE SEED. Rendering an image means `sharp`,
// and `src/adapters/storage/sharp-transcoder.ts` is deliberately THE ONLY FILE IN THIS REPO THAT
// MAY IMPORT IT (see the header there, and src/adapters/README.md). A `require('sharp')` in the
// seed would quietly make that claim false and put a native binding on a code path that runs
// during deploys. So the seam is here, the implementation lives beside the transcoder, and the
// seed depends on neither.
//
// WHY NOT COMMIT REAL PHOTOS. Three reasons, in order: a repo with no binary files stays a repo
// with no binary files; license-clean lawncare photography is a task of its own; and a synthetic
// image cannot be mistaken for evidence, which the next paragraph argues is a requirement rather
// than a shortcoming.
//
// THE OUTPUT MUST BE OBVIOUSLY FAKE, AND THAT IS THE POINT. CLAUDE.md treats a service photo as
// liability documentation. A convincing synthetic image of a cleared driveway, attached to a
// timestamped snow visit, would make the demo *dishonest* rather than unfinished — worse than the
// broken image it replaces, because a broken image cannot be mistaken for a record of work that
// never happened. Every placeholder says so on its face.

import type { Result } from '@/lib/result'

export type PlaceholderImage = {
  bytes: Uint8Array<ArrayBuffer>
  /** Always JPEG, matching `OUTPUT_CONTENT_TYPE` — a seeded object goes down the same read path
   *  as an uploaded one, so it must be the same format the upload path produces. */
  contentType: 'image/jpeg'
  width: number
  height: number
}

export type PlaceholderRequest = {
  /** Drawn large: the service the visit recorded, e.g. 'Snow — lot cleared'. */
  caption: string
  /** Drawn small, under the caption: the object key, so a broken read is traceable to a row. */
  storageKey: string
  /**
   * Chooses the background hue deterministically.
   *
   * DETERMINISM IS A SEED REQUIREMENT, not an aesthetic one: the seed is idempotent by
   * construction (every id is a UUIDv5 of a natural key), and an object whose bytes changed on
   * every run would be the one part of it that drifts.
   */
  seedKey: string
}

export const PLACEHOLDER_ERROR_CODES = {
  /** The renderer is missing or broken — no native binary, no SVG input support. */
  unavailable: 'PLACEHOLDER_RENDERER_UNAVAILABLE',
} as const

/**
 * The band of text every placeholder carries. Asserted by test, and named here rather than
 * inlined in the renderer so a test can require it without matching on pixels.
 */
export const PLACEHOLDER_BANNER = 'SEEDED PLACEHOLDER — NOT A REAL SERVICE PHOTO'

export type PlaceholderRenderer = {
  render(request: PlaceholderRequest): Promise<Result<PlaceholderImage>>
}

/**
 * Landscape, and small on purpose.
 *
 * A phone photo after transcoding is ~300KB at 2048px (see ./transcoder.ts). A flat-colour
 * placeholder at that size would compress to a fraction of it anyway, so matching the real
 * pipeline's dimensions would buy nothing and cost bucket space on a free tier. 1280×960 keeps
 * the 4:3 aspect of a phone camera so the property page's image boxes lay out the way they will
 * with real photos.
 */
export const PLACEHOLDER_WIDTH_PX = 1280
export const PLACEHOLDER_HEIGHT_PX = 960

/**
 * A stable hue in 0–359 from an arbitrary string.
 *
 * FNV-1a, and the choice matters slightly: it must not be `Math.random`, and it must not be a
 * crypto hash whose output would change if we ever changed the algorithm — this value is baked
 * into stored objects. FNV-1a is four lines and frozen.
 *
 * Exported for the test, which asserts stability rather than a particular number.
 */
export function hueFor(seedKey: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < seedKey.length; index += 1) {
    hash ^= seedKey.charCodeAt(index)
    // >>> 0 keeps it an unsigned 32-bit value; JS bitwise math is signed and would go negative.
    hash = (hash * 0x01000193) >>> 0
  }
  return hash % 360
}

/**
 * Escape text for inclusion in SVG character data.
 *
 * NOT PARANOIA ABOUT A TRUSTED STRING. The captions come from `src/db/seed/data.ts` and one of
 * them already reads `40+ posts trimmed by hand`; an unescaped `&` or `<` makes the SVG
 * malformed and the render fails with a parse error that reads like a broken sharp install. The
 * quote forms are included because a caption sits inside an attribute in no current code path but
 * would be one edit away from doing so.
 */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}
