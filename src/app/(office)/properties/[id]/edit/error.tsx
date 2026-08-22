'use client'

// 'use client' IS MANDATORY HERE — an error.tsx boundary calls `reset` on click. The file is a
// boundary, not a screen.
//
// SCOPED TO THE EDIT ROUTE and therefore nearer than the record's own error.tsx, which is what makes
// "couldn't load this property for editing" win over "couldn't load the property".
//
// NOTHING WAS CHANGED, and the message says so. This boundary fires while LOADING the row — the save
// is a Server Action returning a Result (ADR-0003) and never reaches here. An operator who cannot
// tell the two apart will reopen the record to check, so the sentence saves them the trip.

import { LinkButton } from '@/components/ui/button'
import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function EditPropertyError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t open this property for editing"
        message="The record didn’t come back, so there is nothing to edit yet. Nothing was changed and nothing has been lost. Try again, or read the property record while this clears."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <div className="flex flex-wrap justify-center gap-2">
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
