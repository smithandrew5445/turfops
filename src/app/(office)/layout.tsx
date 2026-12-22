import Link from 'next/link'
import { redirect } from 'next/navigation'
import { DemoBanner } from '@/components/shared/demo-banner'
import { brand } from '@/config/brand'
import { requireRole } from '@/auth/guard'
import { redirectTargetFor } from '@/lib/auth'

// OFFICE SHELL. `.scheme-office` is applied here rather than on <body> so the two modes stay
// mutually exclusive: a field route cannot inherit light-mode contrast and vice versa.
//
// Server Component with no 'use client': the nav is links, and the active state is a static
// property of this segment tree. Reaching for usePathname to highlight a tab would turn the
// entire app chrome into a client bundle for one background colour.
//
// ROLE GUARD enforced here (TURF-041): crew sessions are redirected to their own home rather
// than seeing office chrome and a denial wall. The proxy (src/proxy.ts)
// shapes navigation only and is explicitly not the boundary — each page authorizes its own
// reads and each Server Action its own writes (ADR-0002).

/**
 * NEVER PRERENDER OR CACHE AN OFFICE SCREEN. Every page under this layout renders data scoped to
 * the signed-in user, so a build-time snapshot is wrong by construction.
 *
 * FOUND IN PRODUCTION (TURF-041). The first deployment served /board, /properties, /customers and
 * /equipment as STATIC prerenders — `x-nextjs-prerender: 1`, `x-vercel-cache: HIT` — so a request
 * carrying a valid session cookie never reached a server at all and got the HTML generated at build
 * time, which said "You're signed out". The build output marked them `○` (static) and nothing
 * contradicted it.
 *
 * Next could not infer otherwise, and that is the important part rather than a Next complaint. The
 * session is read through `getSessionProvider()`, a `globalThis` indirection that exists to survive
 * module duplication (see src/auth/session-provider.ts). Static analysis cannot see through it to
 * the `headers()` call inside, so these pages looked to the compiler like pure functions of nothing.
 *
 * THE SIGNED-OUT SHELL WAS THE HARMLESS VERSION. The same mechanism, with a page prerendered while
 * a session happened to resolve, would put one user's data in a CDN cache served to everyone —
 * which docs/security-baseline.md forbids outright. Declared at the LAYOUT so a new office page
 * inherits it rather than depending on its author remembering.
 */
export const dynamic = 'force-dynamic'

// 'Board' leads because it is the office HOME (ROLE_HOME.office, TURF-023) — the nav's first item
// should be the screen a sign-in lands on. 'Today' stays and still points at /today, the crew
// screen: a working owner runs a route, and route-policy.ts allows office there deliberately.
// Dead links removed per TURF-041: /schedule, /quotes, /invoices and /settings are unbuilt, so
// four of nine nav items 404'd — a 44% failure rate on the most-clicked chrome.
// THE INVERSE OF THAT AUDIT, found 2026-08-27 and worth naming because the first audit could not see
// it. TURF-041 removed nav items pointing at routes that did not exist. `/equipment` was the opposite
// case — a LIVE route, the whole of Slice 2 plus TURF-033's assignment history, with no inbound link
// from anywhere in the app. Verified exhaustively: every `href` to `/equipment*` was inside the
// equipment sub-tree itself, so the screens were reachable only by hand-typing a URL while the landing
// page advertised "equipment tracking" as shipped.
//
// It survived because every e2e spec enters the slice with `page.goto('/equipment')` and only then
// starts clicking, which proves intra-slice links and is blind to the entry point. Same mechanism that
// left Slice 3's binder unreachable until a link was added to /today.
const NAV = [
  { href: '/board', label: 'Board' },
  { href: '/properties', label: 'Properties' },
  { href: '/today', label: 'Today' },
  { href: '/customers', label: 'Customers' },
  // Assets after the day and the book of business, before the reference material. Also the entry point
  // for the odometer gap report (TURF-060), which is time-sensitive — a mileage reading nobody can
  // recall is gone — so this link is what makes that report findable at all.
  { href: '/equipment', label: 'Equipment' },
  { href: '/crews', label: 'Crews' },
  // Analysis after the assets it analyses, and last before the reference material, because it is the
  // once-a-season question rather than a daily one. Gated on `financials:read` at the page, so a nav
  // item here is not itself an access decision.
  { href: '/costing', label: 'Job costing' },
  { href: '/info', label: 'Info' },
] as const

export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  // Enforce office-only access. A crew session sees office chrome and false "Not available for your role"
  // walls without this — routeAccessFor returns 'redirect' but nothing consumed it (TURF-041).
  const auth = await requireRole('office')
  if (!auth.ok) {
    // Redirect to sign-in if unauthenticated. A forbidden error means the session is valid but
    // the role is wrong (crew trying to reach office) — send them to their own home. This uses
    // ROLE_HOME.crew as the fallback because the only role with a valid session that would be
    // denied here is crew (customer is not enabled, and office is what we're checking for).
    const target = auth.error.code === 'UNAUTHENTICATED' ? '/sign-in' : redirectTargetFor('crew')
    redirect(target)
  }
  return (
    <div className="scheme-office min-h-dvh bg-canvas text-ink">
      {/* Keyboard users reach the record without tabbing the whole nav on every page. */}
      <a
        href="#office-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-ink"
      >
        Skip to content
      </a>

      {/* Above the nav: a visitor should read "this resets" before they invest effort in a form,
          not after they come back and find the row gone (TURF-036). */}
      <DemoBanner />

      <header className="border-b border-hairline bg-surface">
        <nav aria-label="Main" className="mx-auto flex max-w-7xl items-center gap-1 px-4 py-2">
          <Link
            href="/"
            className="mr-4 font-display text-base font-bold tracking-tight text-ink"
          >
            {/* ADR-0004: never a hardcoded literal. */}
            {brand.name}
          </Link>
          <ul className="flex items-center gap-0.5 overflow-x-auto text-sm">
            {NAV.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="block rounded-sm px-2.5 py-1.5 font-medium text-ink-muted hover:bg-sunken hover:text-ink"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main id="office-main" className="mx-auto max-w-7xl px-4 py-6">
        {children}
      </main>
    </div>
  )
}
