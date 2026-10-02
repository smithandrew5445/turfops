import type { MetadataRoute } from 'next'

import { PUBLIC_PAGES, siteOrigin } from '@/config/site'

// ROBOTS.TXT (TURF-074). Default-deny, the same shape as the route policy: disallow everything,
// then allow the handful of pages written for strangers. An allow-list rather than a list of
// private prefixes, so adding an office screen later cannot make it crawlable by omission.
//
// Crawlers resolve Allow/Disallow by LONGEST match, so `Allow: /faq` beats `Disallow: /`. The home
// page is `/$` — a bare `Allow: /` would be exactly as long as the Disallow and allow the whole
// site. `$` is supported by Google and Bing, which are the crawlers this page is written for.
//
// This is a politeness signal, not a control. Every private route is behind a session anyway, and
// the sign-in page separately says `noindex` in its own <head>.
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin()
  return {
    rules: {
      userAgent: '*',
      allow: PUBLIC_PAGES.map((p) => (p.path === '/' ? '/$' : p.path)),
      disallow: '/',
    },
    sitemap: new URL('/sitemap.xml', origin).toString(),
  }
}
