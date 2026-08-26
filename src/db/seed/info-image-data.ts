import type { InferInsertModel } from 'drizzle-orm'

import { infoArticleImages } from '@/db/schema/info'

import { USER_OFFICE } from './accounts'
import { seedId } from './ids'

// INFO ARTICLE IMAGE ROWS — TURF-049 increment 3, TURF-041 launch-readiness item 5.
//
// Two images on "Stringing the weed eater", which is a DRAFT and will remain so (the seed must
// demonstrate the publish gate, and the spec calls it "half written — the photos are on my phone
// still"). The images exist to exercise the image-authoring feature TURF-049 shipped, which is the
// most visually legible feature in Slice 3 but was invisible because the seed wrote no images.

/**
 * One image row, dimensions included.
 *
 * The `width` and `height` are NOT OPTIONAL here, because the renderer returns them on every render
 * and there is no path that legitimately produces an image without knowing its size. The values
 * here match the renderer's output, which is deterministic.
 */
export type SeededInfoImageRow = InferInsertModel<typeof infoArticleImages> & {
  width: number
  height: number
}

export const ARTICLE_STRINGING = seedId('info_article', 'stringing-the-weed-eater')

/**
 * Deterministic storage keys, built the same way the upload path does (via `buildInfoImageKey`).
 *
 * The key is `info/<articleId>/<randomId>.<ext>`. For the seed the "random" id is a stable slug
 * rather than a uuid, so the keys are deterministic — re-running the seed produces the same keys,
 * which makes the object upload idempotent.
 */
const KEY_095_080 = `info/${ARTICLE_STRINGING}/095-vs-080.jpg`
const KEY_SPOOL_ARROW = `info/${ARTICLE_STRINGING}/spool-arrow.jpg`

/**
 * The two images.
 *
 * Alt text is NOT NULLABLE (docs/standards.md § Accessibility), so it is provided here. The text
 * follows the spec in TURF-041 § High value, cheap item 5.
 *
 * `byteSize` is a placeholder (same pattern as `photoRows`): the measured size of the rendered
 * JPEG is written back by `uploadSeededInfoImageObjects`, so the row and the object agree. A
 * hand-written value is kept as the fallback for a storage-less run, where no object exists to
 * measure.
 *
 * The width and height are the renderer's output dimensions (1280x960), which are deterministic.
 */
export const infoImageRows: readonly SeededInfoImageRow[] = [
  {
    id: seedId('info_article_image', KEY_095_080),
    articleId: ARTICLE_STRINGING,
    storageKey: KEY_095_080,
    contentType: 'image/jpeg',
    byteSize: 80000, // Placeholder — overwritten by the upload step.
    width: 1280,
    height: 960,
    altText: '0.095 line next to 0.080 for comparison, thicker one on the left',
    sortOrder: 1,
    uploaderUserId: USER_OFFICE,
  },
  {
    id: seedId('info_article_image', KEY_SPOOL_ARROW),
    articleId: ARTICLE_STRINGING,
    storageKey: KEY_SPOOL_ARROW,
    contentType: 'image/jpeg',
    byteSize: 80000, // Placeholder — overwritten by the upload step.
    width: 1280,
    height: 960,
    altText: 'Arrow stamped on the spool, wind the same direction',
    sortOrder: 2,
    uploaderUserId: USER_OFFICE,
  },
]
