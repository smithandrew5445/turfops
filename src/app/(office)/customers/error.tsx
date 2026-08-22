'use client'

// 'use client' IS MANDATORY HERE. An error.tsx boundary receives `reset` from React and must be able
// to call it on click, which is only possible in a Client Component (node_modules/next/dist/docs/
// 01-app/01-getting-started/10-error-handling.md). This is the justification docs/standards.md
// requires — the file is a boundary, not a screen, and ships almost no JS.
//
// SCOPED TO THE LIST. The detail route has its own error.tsx, which is nearer and therefore wins for
// /customers/[id] — a failed record load must not render "couldn't load the customer list".

import { LinkButton } from '@/components/ui/button'
import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function CustomersError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load the customer list"
        // error.message is scrubbed to a generic string in production builds by React, so the digest
        // is what actually identifies this failure in the server log.
        message="The account list didn’t come back. This is usually the database connection, not your data — nothing has been lost or changed. Try again, or work from the address list in the meantime."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <div className="flex flex-wrap justify-center gap-2">
            {/* reset() re-renders the segment rather than reloading the page, so the app shell and
                scroll position survive. */}
            <RetryButton onClick={reset} variant="primary">
              Try again
            </RetryButton>
            <LinkButton href="/properties" variant="outline" size="lg">
              Properties
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
