import { FileQuestion } from 'lucide-react'
import Link from 'next/link'

import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

// THE ROOT 404 — reached when no route matches and no nested not-found.tsx catches it.
//
// Uses scheme-field (the high-contrast palette) because it works in both environments: the dark
// field scheme is readable on a light background, while the light office scheme on a dark
// background would be low-contrast. The alternative would be detecting the route prefix, but
// that is fragile and creates a third path to test — the safe neutral is simpler.
//
// DELIBERATELY GENERIC. A 404 is the result of a mistyped URL, a stale bookmark, or a bad link
// from an external site — so the person reaching this screen may not have an account at all, and
// cannot be sent to an auth-walled list page. The landing page is public (TURF-024), so that is
// the one safe target that exists for everyone.
export default function NotFound() {
  return (
    <div className="scheme-field min-h-dvh bg-canvas text-ink">
      <div className="flex min-h-dvh items-center justify-center px-4 py-12">
        <EmptyState
          icon={<FileQuestion aria-hidden="true" className="size-8" />}
          title="Page not found"
          description="The page you&apos;re looking for doesn&apos;t exist. If you followed a link here, it may be outdated."
          action={
            <div className="flex flex-col items-center gap-3">
              <LinkButton href="/" variant="primary" size="lg">
                Go home
              </LinkButton>
              <p className="text-sm text-ink-muted">or use your browser&apos;s back button</p>
            </div>
          }
        />
      </div>
    </div>
  )
}
