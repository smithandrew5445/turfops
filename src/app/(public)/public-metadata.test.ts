import { describe, expect, it } from 'vitest'

import { PREVIEW_IMAGE, publicPageMetadata } from './public-metadata'

// The two properties that matter are the ones a shallow merge would lose or a layout would
// override: the page must be indexable despite the (public) layout's noindex, and its canonical
// and preview URL must be ITS path, not the home page's.
describe('publicPageMetadata', () => {
  const metadata = publicPageMetadata({ title: 'T', description: 'D', path: '/faq' })

  it('overrides the (public) layout noindex', () => {
    expect(metadata.robots).toEqual({ index: true, follow: true })
  })

  it('points canonical and og:url at the page itself', () => {
    expect(metadata.alternates?.canonical).toBe('/faq')
    expect(metadata.openGraph?.url).toBe('/faq')
  })

  it('carries title and description into every preview format', () => {
    expect(metadata.openGraph?.title).toBe('T')
    expect(metadata.openGraph?.description).toBe('D')
    expect(metadata.twitter?.title).toBe('T')
    expect(metadata.twitter?.description).toBe('D')
  })

  // Without these the page-level openGraph object erases the file-based image (measured on a
  // production build), and every shared link previews with no picture.
  it('names the preview image in both preview formats', () => {
    expect(metadata.openGraph?.images).toEqual([PREVIEW_IMAGE])
    expect(metadata.twitter?.images).toEqual([PREVIEW_IMAGE])
  })
})
