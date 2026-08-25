import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  MAX_ARTICLE_IMAGES,
  MAX_ARTICLE_IMAGE_BYTES,
  MAX_INFO_ARTICLES,
  infoArticleImageIdSchema,
  uploadInfoArticleImageSchema,
} from './info.schema'

// THE LIMITS THAT KEEP THE PUBLIC DEMO FROM BEING A BILL (TURF-051), and the image upload's own
// validation (TURF-049).
//
// These are the cheapest tests in the project and they guard the most embarrassing failure: the demo
// credentials are printed on an indexed page, so every one of these bounds is the only thing between a
// stranger's script and a paid bucket that a lock rule keeps undeletable for 120 days.

describe('the storage ceilings', () => {
  it('bounds images per article', () => {
    expect(MAX_ARTICLE_IMAGES).toBe(4)
  })

  it('bounds articles in total, which is what makes the image cap meaningful', () => {
    // WITHOUT THIS, THE PER-ARTICLE CAP BOUNDS NOTHING. 4 images × unlimited articles is unlimited
    // storage, which is exactly the hole TURF-051 was filed for — I had assumed the per-article cap was
    // the ceiling, and it is not.
    expect(MAX_INFO_ARTICLES).toBeGreaterThan(0)
    expect(Number.isFinite(MAX_INFO_ARTICLES)).toBe(true)
  })

  it('keeps the worst case a knowable number', () => {
    // The point of a cap is that the exposure can be stated. At the binder profile (~150KB stored),
    // 200 articles × 4 images is ~120MB — a number that fits a free tier and a sentence.
    const worstCaseStoredBytes = MAX_INFO_ARTICLES * MAX_ARTICLE_IMAGES * 150 * 1024
    expect(worstCaseStoredBytes).toBeLessThan(200 * 1024 * 1024)
  })

  it('caps the INPUT generously, because the output size is governed by the profile', () => {
    // 12MB in is what a phone camera produces; `BINDER_PROFILE` decides what is stored. A tight input
    // cap would reject photos the author cannot easily shrink, for no storage benefit.
    expect(MAX_ARTICLE_IMAGE_BYTES).toBe(12 * 1024 * 1024)
  })
})

describe('uploadInfoArticleImageSchema', () => {
  const articleId = '11111111-1111-4111-8111-111111111111'

  it('requires a non-blank description', () => {
    // MATCHES `info_article_images_alt_text_not_blank` IN THE DATABASE. The constraint is the
    // guarantee; this is the readable error. And the reason both exist is that alt text here is the
    // OFFLINE fallback — images are network-only on the crew reader, so a crew in a dead zone reads
    // this string instead of seeing the picture. A blank one is missing content, not missing polish.
    expect(uploadInfoArticleImageSchema.safeParse({ articleId, altText: '   ' }).success).toBe(false)
    expect(uploadInfoArticleImageSchema.safeParse({ articleId, altText: '' }).success).toBe(false)
    expect(uploadInfoArticleImageSchema.safeParse({ articleId }).success).toBe(false)
  })

  it('accepts a real description and trims it', () => {
    const parsed = uploadInfoArticleImageSchema.safeParse({
      articleId,
      altText: '  Grease point, left spindle, behind the pulley  ',
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.altText).toBe('Grease point, left spindle, behind the pulley')
    }
  })

  it('rejects a description too long to be one', () => {
    expect(
      uploadInfoArticleImageSchema.safeParse({ articleId, altText: 'x'.repeat(301) }).success,
    ).toBe(false)
  })

  it('rejects a non-uuid article id', () => {
    // The route handler passes `form.get('articleId')` straight through, so this is the only thing
    // between a hostile string and a query.
    expect(uploadInfoArticleImageSchema.safeParse({ articleId: 'not-a-uuid', altText: 'x' }).success).toBe(false)
    expect(uploadInfoArticleImageSchema.safeParse({ articleId: null, altText: 'x' }).success).toBe(false)
  })

  it('narrows the remove input to one id and nothing else', () => {
    const parsed = infoArticleImageIdSchema.safeParse({
      id: articleId,
      // A caller cannot smuggle extra fields into the delete path.
      articleId: 'ignored',
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(Object.keys(parsed.data)).toEqual(['id'])
  })
})

describe('no write path branches on the demo flag', () => {
  // THE ARCHITECTURAL PROPERTY THIS TICKET DECIDED NOT TO SPEND (TURF-051).
  //
  // The tempting fix for "the demo is a public upload endpoint" is to gate uploads on
  // `NEXT_PUBLIC_DEMO_MODE`. `src/lib/demo/demo-mode.ts` argues against it: a flag that switches
  // authorization behaviour means every write path grows a second branch that only runs on one
  // deployment and is therefore the branch nobody tests. The demo and the owner's deployment run
  // byte-identical write logic, and a misconfigured flag can only mislabel a banner.
  //
  // That is a property worth a test rather than a comment, because it is exactly the shortcut a future
  // change would reach for under time pressure. Asserted against the real source of the write modules.
  const WRITE_MODULES = [
    'src/actions/info.ts',
    'src/app/api/info-images/route.ts',
    'src/actions/photos.ts',
    'src/app/api/photos/route.ts',
  ]

  it.each(WRITE_MODULES)('%s does not read NEXT_PUBLIC_DEMO_MODE or isDemoMode', (relativePath) => {
    const source = readFileSync(join(process.cwd(), relativePath), 'utf8')
    expect(source).not.toMatch(/NEXT_PUBLIC_DEMO_MODE/)
    expect(source).not.toMatch(/isDemoMode/)
  })
})
