import type { Metadata } from 'next'

import { brand } from '@/config/brand'

// THE <head> FOR A PAGE WRITTEN FOR STRANGERS (TURF-074): title, description, canonical URL,
// link-preview tags, and the explicit `index` that overrides the (public) layout's noindex.
//
// ONE FUNCTION, because Next merges metadata SHALLOWLY: a page that sets `openGraph` replaces the
// parent's whole `openGraph` object rather than extending it. Defining site name and type once in
// the root layout would silently vanish from every page that set its own og:title. Building the
// full set here means each page states four facts and cannot forget the fifth.
//
// Relative URLs resolve against `metadataBase` (src/app/layout.tsx).
//
// THE PREVIEW IMAGE IS NAMED HERE EXPLICITLY, and that was learned the hard way. The docs say a
// file-based image "overrides the metadata object" — but src/app/opengraph-image.tsx is applied at
// the ROOT segment, and this page-level `openGraph` then replaces the root's whole `openGraph`,
// image included. Measured: the production build rendered og:title and no og:image at all. So the
// image file and this object share one definition, and the image file reads it rather than the
// reverse.
export const PREVIEW_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: `${brand.name} — field-service software for lawncare, landscaping and snow removal`,
} as const

export function publicPageMetadata({
  title,
  description,
  path,
}: {
  title: string
  description: string
  path: string
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    robots: { index: true, follow: true },
    openGraph: {
      title,
      description,
      url: path,
      siteName: brand.name,
      type: 'website',
      locale: 'en_US',
      images: [PREVIEW_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [PREVIEW_IMAGE],
    },
  }
}
