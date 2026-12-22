'use client'

// An error boundary has to be a client component to call `reset`.

import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function CrewsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load the crews"
        message="The roster didn’t come back. This is usually the database connection, not your data. Try again."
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
