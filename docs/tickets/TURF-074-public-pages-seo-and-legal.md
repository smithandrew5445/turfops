# TURF-074: Public pages — legal, FAQ, SEO files, link previews, one-tap demo sign-in

Slice: cross-cutting — the public front door
Status: done — 2026-10-02. Two owner items moved or remain; see the criteria.
Size: M

## Why
The landing page is the first thing a hiring manager sees, and the public surface around it was
incomplete: robots.txt and the web manifest 307'd to sign-in (TURF-041's findings), there was no
sitemap, no canonical URL, no link-preview image, no privacy policy or terms, and trying the demo
meant copying two strings on a phone.

## Decisions (owner, 2026-09-22)
- **No analytics.** So no cookie banner: the only cookie is the strictly-necessary session cookie.
- **Privacy and terms cover the public demo only**, not the business's real customers.
- **The FAQ is written for hiring managers**, not lawncare customers.

## Acceptance criteria
- [x] `/robots.txt` served with no session: disallow all, allow only the public pages, name the sitemap
- [x] `/sitemap.xml` lists exactly the public pages (`src/config/site.ts` PUBLIC_PAGES)
- [x] `/manifest.webmanifest` and `/opengraph-image` reachable with no session
- [x] `/privacy`, `/terms`, `/faq` exist, are public, indexable, and linked from a footer
- [x] Every public page has its own canonical, description, og:*, twitter:* and og:image
- [x] Sign-in stays `noindex`
- [x] "Sign in as Office / Crew" pre-fill the shared demo login; an unknown `?demo=` fills nothing
- [x] No public page links to a 4xx/5xx (e2e crawl)
- [ ] ~~Owner replaces `brand.supportEmail`~~ — moved to **TURF-075**; deliberately left as the placeholder for now
- [x] Governing law in `/terms` — owner chose **Minnesota**, not Indiana (2026-10-02)
- [ ] Owner has the legal pages read by someone qualified before relying on them

## Fixed alongside, before commit (owner asked, 2026-09-22)
- The landing page's "not built" list claimed no crew materials capture (shipped in TURF-028) and
  omitted the manual stop ordering (TURF-068) and the first costing screen (Slice 6). Corrected.
- `upload-status-parity.test.ts` failed on Windows only: it looked for `photos/route.ts` in a
  `join()`ed path, which has backslashes there. Separators are normalised.
- Node: `engines: >=20.9.0` plus `.npmrc` `engine-strict=true` and `.nvmrc` (24). Node 19.7 had
  installed with native bindings silently missing, which surfaced as unrelated-looking crashes.

## Notes
- A route-group `opengraph-image` is served at a HASHED path (`/opengraph-image-1c1a04`), which the
  proxy's exact-match list cannot name — so it lives at the app root. Found by the production build.
- A page-level `openGraph` object erases the root's file-based og:image (shallow merge). Measured on
  a production build; `publicPageMetadata` names the image explicitly.
- Privacy claims are each traced to code in the header of `src/app/(public)/privacy/page.tsx`. When
  the Census geocoder gets a caller, addresses leave for the Census Bureau and that page must say so.
- Tests: `seo-files.test.ts`, `public-metadata.test.ts`, route-policy additions (incl. PUBLIC_PAGES ⇄
  route policy ⇄ disk), `e2e/public-pages.spec.ts` (13 specs, signed-out project).
