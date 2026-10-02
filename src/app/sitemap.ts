import type { MetadataRoute } from 'next'

import { PUBLIC_PAGES, siteOrigin } from '@/config/site'

// SITEMAP.XML (TURF-074). Only the public pages — every other route needs a session, and listing
// a URL that answers with a redirect to /sign-in is how a sitemap teaches a search engine to
// distrust it.
//
// No `lastModified`. The honest value is "when this copy last changed", which nothing here knows;
// the build time would claim every page changed on every deploy, and crawlers learn to ignore a
// sitemap that always says that.
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin()
  return PUBLIC_PAGES.map((page) => ({
    url: new URL(page.path, origin).toString(),
    changeFrequency: page.changeFrequency,
    priority: page.priority,
  }))
}
