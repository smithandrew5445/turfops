import type { Metadata, Viewport } from 'next'

import { brand } from '@/config/brand'

// PUBLIC SHELL — the route group that is reachable without a session.
//
// `.scheme-field` IS THE DELIBERATE CHOICE, and it is the one real design decision in this file.
//
// The two existing shells pick a scheme from WHO is looking: office is light and dense, field is
// near-black and glove-sized. Sign-in cannot know who is looking — it is the screen that runs
// before a role exists. So it is chosen by CONDITIONS instead, and the conditions are asymmetric:
//
//   - An office user signing in at a desk in a lit room reads a dark form perfectly well. The
//     cost is aesthetic.
//   - A crew member signing in at 4am during a snow event, or in direct summer sun with gloves
//     on, is the case that FAILS on the wrong choice. A white full-screen form at 4am is
//     genuinely blinding, and it destroys the dark adaptation someone needs to then drive a
//     truck (docs/domain-rules.md §4 has crews working overnight).
//
// Only one of those two is a usability failure rather than a preference, so the field scheme
// wins. It also means the crew's very first screen matches every screen after it — the sign-in
// page does not flash white and then hand over to a black app.
//
// Server Component: a class name, a viewport, and metadata.

export const metadata: Metadata = {
  // ADR-0004: never a hardcoded literal.
  title: `Sign in — ${brand.name}`,
  // Nothing under (public) should ever reach a search index or a link preview. The sign-in page
  // has no public content and an indexed login form is only ever a phishing target.
  robots: { index: false, follow: false },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // `maximumScale` is deliberately unset and zoom is NOT disabled: locking pinch-zoom is a WCAG
  // failure, and someone squinting at an email field in glare is exactly who needs it.
  themeColor: '#060f0a',
}

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="scheme-field min-h-dvh bg-canvas text-ink">
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:bg-accent focus:px-3 focus:py-2 focus:font-semibold focus:text-accent-ink"
      >
        Skip to content
      </a>
      {children}
    </div>
  )
}
