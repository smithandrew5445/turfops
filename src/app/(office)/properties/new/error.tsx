'use client'

// 'use client' IS MANDATORY HERE. An error.tsx boundary receives `reset` from React and must be able
// to call it on click, which is only possible in a Client Component. This is the justification
// docs/standards.md requires — the file is a boundary, not a screen, and ships almost no JS.
//
// SCOPED TO THE CREATE ROUTE, so a failure fetching the account list does not render the property
// list's "couldn't load the address list" message.
//
// THE WORDING IS SPECIFIC ABOUT WHAT WAS NOT SAVED. This boundary catches a failure BEFORE the form
// renders — nothing has been submitted, so there is nothing to lose. Saying so plainly is the
// difference between the operator retyping an address and wondering whether they created a duplicate.

import { LinkButton } from '@/components/ui/button'
import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function NewPropertyError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t open the property form"
        message="The list of accounts didn’t come back, and a property has to bill to one. Nothing was saved and no property was created. This is usually the database connection, not your data."
        // error.message is scrubbed to a generic string in production builds by React, so the digest
        // is what actually identifies this failure in the server log.
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <div className="flex flex-wrap justify-center gap-2">
            {/* reset() re-renders the segment rather than reloading, so the app shell survives. */}
            <RetryButton onClick={reset} variant="primary">
              Try again
            </RetryButton>
            <LinkButton href="/properties" variant="outline" size="lg">
              Back to properties
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
