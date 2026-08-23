import 'server-only'

import { err, ok, type Result } from '@/lib/result'
import {
  escapeXml,
  hueFor,
  PLACEHOLDER_BANNER,
  PLACEHOLDER_ERROR_CODES,
  PLACEHOLDER_HEIGHT_PX,
  PLACEHOLDER_WIDTH_PX,
  type PlaceholderImage,
  type PlaceholderRenderer,
  type PlaceholderRequest,
} from './placeholder'

// THE SECOND FILE THAT MAY IMPORT `sharp`, and it sits next to the first for that reason.
// ./sharp-transcoder.ts says it is the only one; this file is the amendment to that claim rather
// than a violation of it, because the rule's purpose is that the native binding stays inside
// src/adapters/storage — not that exactly one file uses it. What must remain true is that nothing
// in src/db, src/actions or src/app imports it, and that a swap away from sharp touches only this
// directory.
//
// THE IMPORT IS DYNAMIC FOR THE SAME LOAD-BEARING REASON as the transcoder's: a static import of a
// native binding is resolved by `next build`, so a platform with no prebuilt binary would fail the
// whole build instead of degrading one feature. Here the degraded feature is "the seed says it
// could not draw placeholders", which is a `Result` the caller reports and continues past.

type SharpModule = {
  (input: Uint8Array | Buffer, options?: import('sharp').SharpOptions): import('sharp').Sharp
  format: import('sharp').FormatEnum
}

let cached: SharpModule | null = null
let loadFailure: unknown = null

async function loadSharp(): Promise<Result<SharpModule>> {
  if (cached !== null) return ok(cached)
  if (loadFailure !== null) return unavailable('load', loadFailure)

  try {
    const mod: unknown = await import('sharp')
    const candidate = typeof mod === 'function' ? mod : (mod as { default?: unknown }).default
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
  console.error(`[placeholder:sharp] ${operation} failed`, detail)
  return err({
    code: PLACEHOLDER_ERROR_CODES.unavailable,
    message: 'Placeholder images could not be rendered. Photo rows were written without objects.',
  })
}

/**
 * Wrap a caption onto lines short enough to fit the canvas.
 *
 * SVG has no text wrapping — `<text>` is one line, and an overlong caption simply runs off the
 * right edge and is silently cropped by the render. The longest seeded caption is 76 characters
 * ('East entrance and ADA spaces, 6:18am — ahead of the 6:30 contract time'), so this is not a
 * hypothetical.
 *
 * Breaks on spaces only. A single word longer than the limit overflows its line rather than being
 * hyphenated: an object key is one such word, and splitting it would make the traceability the key
 * is drawn for worse, not better.
 */
function wrap(text: string, charsPerLine: number): string[] {
  const lines: string[] = []
  let current = ''
  for (const word of text.split(/\s+/).filter((part) => part !== '')) {
    if (current === '') {
      current = word
    } else if (current.length + 1 + word.length <= charsPerLine) {
      current = `${current} ${word}`
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current !== '') lines.push(current)
  return lines
}

/**
 * The placeholder, as SVG, which sharp rasterises.
 *
 * WHY SVG RATHER THAN DRAWING PIXELS. sharp can composite text only via SVG input; there is no
 * text primitive. libvips reports `svg` buffer input in this environment (verified), and if a
 * build lacks it the render fails as `unavailable` and the seed says so — the same handled path as
 * a missing binary.
 *
 * `system-ui, sans-serif`: rendering happens through libvips' SVG rasteriser using whatever fonts
 * the machine has, so a named font would silently fall back anyway. The text is legible in every
 * fallback, and nothing about the placeholder depends on typography.
 */
function svgFor(request: PlaceholderRequest): string {
  const hue = hueFor(request.seedKey)
  const captionLines = wrap(request.caption, 42)

  // Diagonal stripes plus a full-width banner. THE VISUAL GRAMMAR IS DELIBERATE: hazard stripes
  // and a stated disclaimer are how a placeholder announces itself at thumbnail size, where text
  // is unreadable. A viewer scrolling a property page must be able to tell these are not photos
  // WITHOUT clicking one, or the demo is quietly claiming to hold evidence it does not hold.
  const captionMarkup = captionLines
    .map(
      (line, index) =>
        `<text x="640" y="${430 + index * 58}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="46" font-weight="600" fill="#ffffff">${escapeXml(line)}</text>`,
    )
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PLACEHOLDER_WIDTH_PX}" height="${PLACEHOLDER_HEIGHT_PX}" viewBox="0 0 1280 960">
  <defs>
    <pattern id="stripes" width="56" height="56" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
      <rect width="56" height="56" fill="hsl(${hue} 34% 26%)"/>
      <rect width="28" height="56" fill="hsl(${hue} 34% 31%)"/>
    </pattern>
  </defs>
  <rect width="1280" height="960" fill="url(#stripes)"/>
  <rect x="0" y="120" width="1280" height="104" fill="#000000" fill-opacity="0.72"/>
  <text x="640" y="188" text-anchor="middle" font-family="system-ui, sans-serif" font-size="40" font-weight="700" letter-spacing="1.5" fill="#ffd24a">${escapeXml(PLACEHOLDER_BANNER)}</text>
  ${captionMarkup}
  <text x="640" y="812" text-anchor="middle" font-family="ui-monospace, monospace" font-size="24" fill="#ffffff" fill-opacity="0.7">${escapeXml(request.storageKey)}</text>
  <text x="640" y="864" text-anchor="middle" font-family="system-ui, sans-serif" font-size="24" fill="#ffffff" fill-opacity="0.7">Generated by the demo seed (TURF-044)</text>
</svg>`
}

export function createSharpPlaceholderRenderer(): PlaceholderRenderer {
  return {
    async render(request: PlaceholderRequest): Promise<Result<PlaceholderImage>> {
      const loaded = await loadSharp()
      if (!loaded.ok) return loaded
      const sharp = loaded.data

      try {
        const output = await sharp(Buffer.from(svgFor(request)))
          // Same envelope the upload path writes (./transcoder.ts): JPEG out, progressive,
          // mozjpeg, and NO `.withMetadata()`. A seeded object that differed in format from an
          // uploaded one would make the demo's read path unrepresentative of production.
          .jpeg({ quality: 82, progressive: true, mozjpeg: true })
          .toBuffer({ resolveWithObject: true })

        return ok({
          // Copied out of the Buffer for the reason ./sharp-transcoder.ts documents: a Buffer's
          // ArrayBuffer may be a shared pool slab, and `PutObjectInput.body` is pinned to
          // `Uint8Array<ArrayBuffer>`.
          bytes: new Uint8Array(
            output.data.buffer.slice(
              output.data.byteOffset,
              output.data.byteOffset + output.data.byteLength,
            ),
          ) as Uint8Array<ArrayBuffer>,
          contentType: 'image/jpeg',
          width: output.info.width,
          height: output.info.height,
        })
      } catch (cause) {
        // Unlike the transcoder there is no `undecodable` case here: the input is a string this
        // file just built, so a failure is the renderer's, never the caller's.
        return unavailable('render', cause)
      }
    },
  }
}
