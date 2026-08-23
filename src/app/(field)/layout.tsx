import type { Metadata, Viewport } from 'next'

import { DemoBanner } from '@/components/shared/demo-banner'

// FIELD SHELL. `.scheme-field` is applied here, so the near-black high-contrast palette is a
// property of the route group rather than a user preference someone can flip off by accident at
// 4am. Dark is not a toggle here: it is the working condition (docs/domain-rules.md §4).
//
// Server Component — the shell is a class name and a viewport declaration.
//
// TODO(TURF-011): requireRole('crew', 'office') here. A working owner runs a route, so office
// is allowed in (src/lib/auth/route-policy.ts).

/**
 * NEVER PRERENDER OR CACHE A CREW SCREEN. See the long note on the office layout for the production
 * failure this prevents (TURF-041) — pages were served from the CDN as build-time HTML that read
 * "You're signed out", because static analysis cannot see the `headers()` call behind
 * `getSessionProvider()`.
 *
 * IT MATTERS MORE HERE THAN ON THE OFFICE SIDE. `/today` is scoped to ONE crew's assigned work for
 * ONE day: a cached copy is not merely stale, it is another crew's route, or yesterday's. And the
 * money-redaction guarantees listed below are applied per VIEWER at query time — a response cached
 * for one viewer and replayed to another is exactly the path that would defeat all three of them at
 * once.
 *
 * The offline story is unaffected: the service worker caches deliberately and on its own terms
 * (public/sw.js, TURF-027). What must not happen is a SHARED CDN cache of a per-crew page.
 */
export const dynamic = 'force-dynamic'
//
// WHAT KEEPS MONEY OFF THIS SCREEN — three mechanisms, none of them this layout:
//   1. src/db/queries/todays-route.ts omits the money COLUMN from the SELECT for a viewer
//      without `financials:read`. An unread column cannot leak.
//   2. `FieldDay` (src/components/field/field-view-model.ts) has no field able to hold money,
//      so adding one is a type error, not a review catch.
//   3. src/db/queries/visits.ts calls assertNoRestrictedFields on the assembled payload before
//      returning it — the runtime backstop for the two static guarantees above.
// This layout is a class name and a viewport; it enforces nothing and must not be read as if
// it did.

export const metadata: Metadata = {
  // The crew installs this to the home screen; the short title is what fits under the icon.
  title: 'Today',
}

export const viewport: Viewport = {
  // `maximumScale` is deliberately NOT set and zoom is NOT disabled: locking pinch-zoom is a
  // WCAG failure, and a crew member reading a gate code in glare is exactly who needs it.
  width: 'device-width',
  initialScale: 1,
  // Matches --canvas in .scheme-field, so the browser chrome does not flash white on a dark
  // screen during navigation.
  themeColor: '#060f0a',
}

export default function FieldLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="scheme-field min-h-dvh bg-canvas text-ink">
      <a
        href="#field-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:bg-accent focus:px-3 focus:py-2 focus:font-semibold focus:text-accent-ink"
      >
        Skip to current stop
      </a>
      {/* The crew screen is the one a hiring manager is most likely to be looking at, and
          `updateCrewNotes` is the shortest path from a visitor to arbitrary text on it (TURF-036).
          Semantic tokens only, so this reads correctly in the dark field palette too. */}
      <DemoBanner />
      {children}
    </div>
  )
}
