import { LockKeyhole } from 'lucide-react'
import Link from 'next/link'

import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

/** The denial says nothing about which role would be allowed (src/lib/auth/errors.ts). */
export function LeadsDenied({ message }: { message: string }) {
  return (
    <div className="py-12">
      <EmptyState
        icon={<LockKeyhole aria-hidden="true" className="size-8" />}
        title="Not available for your role"
        description={message}
        action={
          <LinkButton href="/sign-in" variant="primary" size="lg">
            Sign in
          </LinkButton>
        }
      />
    </div>
  )
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-2 text-base">
      <Link href={href} className="text-ink-muted underline decoration-hairline-strong underline-offset-4 hover:text-ink">
        {children}
      </Link>
    </nav>
  )
}

export const PAGE_TITLE = 'lettering text-4xl leading-none font-bold text-ink'
