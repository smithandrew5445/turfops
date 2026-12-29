'use client'

// An error boundary has to be a Client Component: React hands it `reset` to call on click.

import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function LeadsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load your leads"
        message="The leads didn’t come back. This is usually the database connection. Try again. If you were saving something, check that it was saved."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <RetryButton onClick={reset} variant="primary">
            Try again
          </RetryButton>
        }
      />
    </div>
  )
}
