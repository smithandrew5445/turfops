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
