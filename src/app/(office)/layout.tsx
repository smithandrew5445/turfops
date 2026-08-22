import Link from 'next/link'
import { DemoBanner } from '@/components/shared/demo-banner'
import { brand } from '@/config/brand'

// OFFICE SHELL. `.scheme-office` is applied here rather than on <body> so the two modes stay
// mutually exclusive: a field route cannot inherit light-mode contrast and vice versa.
//
// Server Component with no 'use client': the nav is links, and the active state is a static
// property of this segment tree. Reaching for usePathname to highlight a tab would turn the
// entire app chrome into a client bundle for one background colour.
//
// TODO(TURF-011): call requireRole('office') here once a sign-in page exists. The proxy
// (src/proxy.ts) shapes navigation only and is explicitly not the boundary — each page
// authorizes its own reads and each Server Action its own writes (ADR-0002).

// 'Board' leads because it is the office HOME (ROLE_HOME.office, TURF-023) — the nav's first item
// should be the screen a sign-in lands on. 'Today' stays and still points at /today, the crew
// screen: a working owner runs a route, and route-policy.ts allows office there deliberately.
const NAV = [
  { href: '/board', label: 'Board' },
  { href: '/properties', label: 'Properties' },
  { href: '/today', label: 'Today' },
  { href: '/schedule', label: 'Schedule' },
  { href: '/customers', label: 'Customers' },
  // Slice 3. Live, unlike the four dead links below it — /schedule, /quotes, /invoices and /settings
  // are still placeholders, and adding a fifth dead one would have been worse than adding none.
  { href: '/info', label: 'Info' },
  { href: '/quotes', label: 'Quotes' },
  { href: '/invoices', label: 'Invoices' },
  { href: '/settings', label: 'Settings' },
] as const

export default function OfficeLayout({ children }: { children: React.ReactNode }) {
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
