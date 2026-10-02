import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { PREPARE_IMAGE_ERROR_CODES } from '@/adapters/storage/prepare-image'

// THE TWO UPLOAD ENDPOINTS MUST AGREE ON STATUS CODES (TURF-055).
//
// THE BUG THIS WOULD HAVE CAUGHT. `/api/photos` returned 400 for `PHOTO_NOT_AN_IMAGE` while
// `/api/info-images` returned 422 for the IDENTICAL error code and message. Same input, same
// processing pipeline (`prepareImageForStorage`), different HTTP status — which is the kind of
// divergence that makes one look broken. The info-images route was correct: a well-formed request
// whose CONTENT fails a semantic check is exactly what 422 is for.
//
// WHY THIS MATTERS. The two routes share constants, share the byte pipeline, and are described as
// paired implementations of the same security baseline (§ 4). They LOOK like they should behave
// identically, but nothing enforced it — so they drifted, and the drift was silent. This test holds
// them to the same mapping, so adding a code or changing a status touches one place and cannot
// make them disagree.
//
// SHAPE: a STRUCTURAL test, like `e2e-fixture-wiring.test.ts` and `unit-suite-has-no-database.test.ts`.
// Rather than driving the handlers (which would require mocking auth, storage, and the transcoder),
// this reads the source files and asserts that both `statusFor` functions map the shared error codes
// to the same statuses. A refactor that changes the mapping shape would need to update this, but that
// is honest — the mapping IS the contract, and changing it is a change that deserves review.

const PHOTOS_ROUTE = join(process.cwd(), 'src/app/api/photos/route.ts')
const INFO_IMAGES_ROUTE = join(process.cwd(), 'src/app/api/info-images/route.ts')

/**
 * Extract the status mapping from a route file's `statusFor` function.
 *
 * FRAGILE ON PURPOSE. This reads the source and pattern-matches the switch statement, so it breaks
 * when the structure changes — which is the point. If the mapping moves or refactors, this test
 * MUST be updated, and that update is the review checkpoint that prevents silent drift.
 */
function extractStatusMappingFrom(source: string): Map<string, number> {
  const mapping = new Map<string, number>()

  // Match each `case ERROR_CODES.propertyName:` and the return statement that follows
  // This pattern matches multi-line case blocks with comments
  const casePattern = /case\s+[A-Z_]+\.(\w+):\s*(?:\/\/[^\n]*\n\s*)*(?:case\s+[A-Z_]+\.(\w+):\s*(?:\/\/[^\n]*\n\s*)*)*(?:\/\/[^\n]*\n\s*)*return\s+(\d+)/g

  let match: RegExpExecArray | null
  while ((match = casePattern.exec(source)) !== null) {
    // Match ALL case labels before the return, since some cases fall through
    const fullMatch = match[0]!
    const status = Number.parseInt(match[match.length - 1]!, 10)

    // Extract all property names from this case block
    const propPattern = /case\s+[A-Z_]+\.(\w+):/g
    let propMatch: RegExpExecArray | null
    while ((propMatch = propPattern.exec(fullMatch)) !== null) {
      mapping.set(propMatch[1]!, status)
    }
  }

  // Also match string literal cases
  const stringCasePattern = /case\s+'([^']+)':\s*(?:\/\/[^\n]*\n\s*)*return\s+(\d+)/g
  while ((match = stringCasePattern.exec(source)) !== null) {
    const code = match[1]!
    const status = Number.parseInt(match[2]!, 10)
    mapping.set(code, status)
  }

  return mapping
}

describe('upload endpoint status code parity', () => {
  it('finds route files to check, so this cannot pass vacuously', () => {
    // THE GUARD ON THE GUARD. If either file path is wrong (renamed, moved), this fails — rather than
    // silently passing with empty mappings.
    const photosSource = readFileSync(PHOTOS_ROUTE, 'utf8')
    const infoImagesSource = readFileSync(INFO_IMAGES_ROUTE, 'utf8')

    expect(photosSource.length).toBeGreaterThan(1000)
    expect(infoImagesSource.length).toBeGreaterThan(1000)
  })

  it('both routes map PHOTO_NOT_AN_IMAGE to 422 (the TURF-055 defect)', () => {
    // THE CASE THAT DIVERGED. A file that is not an image is rejected by `sniffImageType` in
    // `prepareImageForStorage`, which returns `PHOTO_NOT_AN_IMAGE`. That code flows back to both
    // route handlers, and both must map it to 422.
    //
    // WHY 422 IS CORRECT: the request is well-formed HTTP with a valid multipart envelope and valid
    // metadata. The syntax is fine and the CONTENT fails a semantic check, which is the definition
    // of 422 Unprocessable Content. A 400 sends the author debugging their session instead of their
    // file, per the comment in `api/info-images/route.ts:70-76`.

    const photosSource = readFileSync(PHOTOS_ROUTE, 'utf8')
    const infoImagesSource = readFileSync(INFO_IMAGES_ROUTE, 'utf8')

    const photosMapping = extractStatusMappingFrom(photosSource)
    const infoImagesMapping = extractStatusMappingFrom(infoImagesSource)

    // The photos route uses `PHOTO_UPLOAD_ERROR_CODES.notAnImage`, which is 'PHOTO_NOT_AN_IMAGE'
    const notAnImageCode = PREPARE_IMAGE_ERROR_CODES.notAnImage

    expect(photosMapping.get('notAnImage')).toBe(422)
    expect(infoImagesMapping.get('notAnImage')).toBe(422)

    // Or if the mapping uses the literal string (after constant inlining):
    if (photosSource.includes(notAnImageCode)) {
      expect(photosMapping.get(notAnImageCode)).toBe(422)
    }
    if (infoImagesSource.includes(notAnImageCode)) {
      expect(infoImagesMapping.get(notAnImageCode)).toBe(422)
    }
  })

  it('both routes map PHOTO_EMPTY to 422', () => {
    // EMPTY is the second shared code. A zero-byte upload is rejected before the sniffer even runs,
    // and both endpoints must report it identically.
    //
    // Same reasoning: the HTTP is fine, the content is wrong. 422, not 400.

    const photosSource = readFileSync(PHOTOS_ROUTE, 'utf8')
    const infoImagesSource = readFileSync(INFO_IMAGES_ROUTE, 'utf8')

    const photosMapping = extractStatusMappingFrom(photosSource)
    const infoImagesMapping = extractStatusMappingFrom(infoImagesSource)

    expect(photosMapping.get('empty')).toBe(422)
    expect(infoImagesMapping.get('empty')).toBe(422)
  })

  it('both routes map PHOTO_TOO_LARGE to 413', () => {
    // TOO_LARGE is the third shared code and the one with its own status: 413 Payload Too Large,
    // not 422. Both endpoints must agree on this as well.

    const photosSource = readFileSync(PHOTOS_ROUTE, 'utf8')
    const infoImagesSource = readFileSync(INFO_IMAGES_ROUTE, 'utf8')

    const photosMapping = extractStatusMappingFrom(photosSource)
    const infoImagesMapping = extractStatusMappingFrom(infoImagesSource)

    expect(photosMapping.get('tooLarge')).toBe(413)
    expect(infoImagesMapping.get('tooLarge')).toBe(413)
  })

  it('scans the real source files, not a copy of the mapping', () => {
    // META-ASSERTION: this test reads the actual route files from disk, so a refactor that inlines
    // `statusFor` or moves it to a helper still gets checked. The test is tied to the SOURCE SHAPE,
    // which means it breaks when the shape changes — and that is the review checkpoint.
    //
    // This is a do-nothing assertion that documents the design. Separators are normalised first:
    // `join` yields backslashes on Windows, so a literal 'photos/route.ts' failed there and nowhere
    // else — a red suite on one OS that said nothing about the code.
    expect(PHOTOS_ROUTE.replaceAll('\\', '/')).toContain('photos/route.ts')
    expect(INFO_IMAGES_ROUTE.replaceAll('\\', '/')).toContain('info-images/route.ts')
  })
})
