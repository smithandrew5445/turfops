'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

export type OfficeNavItem = { href: string; label: string }

// 'use client' for one reason: a layout does not re-render on navigation, so only the client knows
// which page is current. Just the links are here, so the shell and its role guard stay on the server.
export function OfficeNavLinks({ items }: { items: readonly OfficeNavItem[] }) {
  const pathname = usePathname()

  return (
    <ul className="flex items-end gap-0.5 self-end overflow-x-auto px-1 pt-1 text-sm">
      {items.map((item) => {
        const isCurrent = pathname === item.href || pathname.startsWith(`${item.href}/`)
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={isCurrent ? 'page' : undefined}
              // The current tab takes the page's own background, so it reads as the front folder.
              className={cn(
                'block rounded-t-md px-3 pt-2 pb-2.5 font-medium whitespace-nowrap focus-visible:-outline-offset-3',
                isCurrent
                  ? 'bg-canvas text-ink'
                  : 'text-ink-inverse/85 hover:bg-white/10 hover:text-ink-inverse',
              )}
            >
              {item.label}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
