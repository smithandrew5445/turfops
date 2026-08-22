'use client'

// 'use client' IS MANDATORY HERE — an error.tsx boundary receives `reset` from React and must be able
// to call it on click. See the note in ../error.tsx.
//
// NEARER THAN THE LIST BOUNDARY, so a failed record load renders this rather than "couldn't load the
// customer list". Two different failures deserve two different sentences and two different ways out.

import { LinkButton } from '@/components/ui/button'
import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function CustomerError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load this account"
        message="The customer record didn’t come back. Nothing has been lost or changed — this is usually the database connection. Try again, or go back to the account list."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <div className="flex flex-wrap justify-center gap-2">
            <RetryButton onClick={reset} variant="primary">
              Try again
            </RetryButton>
            <LinkButton href="/customers" variant="outline" size="lg">
              All customers
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
