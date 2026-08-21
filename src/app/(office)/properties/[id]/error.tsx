'use client'

// 'use client' IS MANDATORY HERE. An error.tsx boundary receives a `reset` function from
// React and must be able to call it on click; that is only possible in a Client Component
// (node_modules/next/dist/docs/01-app/01-getting-started/10-error-handling.md). This is the
// justification required by docs/standards.md — the file is a boundary, not a screen, and it
// ships almost no JS.

import { ErrorState, RetryButton } from '@/components/ui/error-state'
import { LinkButton } from '@/components/ui/button'

export default function PropertyError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load this property record"
        // error.message is scrubbed to a generic string in production builds by React, so
        // the digest below is what actually identifies the failure in the server log.
        message="The record didn’t come back. This is usually the database connection, not your data — nothing has been lost. Try again, or head back to the customer list."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <div className="flex flex-wrap justify-center gap-2">
            {/* reset() re-renders the segment; it does not reload the page, so scroll position
                and the rest of the app shell survive. */}
            <RetryButton onClick={reset} variant="primary">
              Try again
            </RetryButton>
            <LinkButton href="/customers" variant="outline" size="lg">
              Back to customers
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
