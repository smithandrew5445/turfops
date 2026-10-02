import Link from 'next/link'

import { brand } from '@/config/brand'

// THE FOOTER ON PUBLIC PAGES (TURF-074): where a visitor expects the privacy policy, the terms, and
// the questions. Rendered by the landing, FAQ and legal pages — deliberately NOT by the (public)
// layout, because the sign-in page shares that layout and has a standing rule of no small links
// (see its header): it is a 4am, gloved, crew screen, and a stray tap there loses a sign-in.
//
// Links carry `py-2` for a ~40px row: this is an office-and-phone reading surface, not a field
// control, but a thumb still has to hit "Privacy" without hitting "Terms".
const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/faq', label: 'FAQ' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
  { href: '/sign-in', label: 'Sign in' },
] as const

export function PublicFooter() {
  return (
    <footer className="mt-16 border-t border-hairline pt-6 text-sm text-ink-muted">
      <nav aria-label="Site">
        <ul className="flex flex-wrap gap-x-5">
          {LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="inline-block py-2 underline underline-offset-4 hover:text-ink focus-visible:text-ink"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <p className="mt-3 text-ink-subtle">
        {brand.name} is a working name. No analytics, no advertising, no tracking cookies.
      </p>
    </footer>
  )
}
