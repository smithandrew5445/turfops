'use client'

// 'use client' IS MANDATORY: an error.tsx boundary is handed a `reset` callback by React and
// must be able to invoke it (node_modules/next/dist/docs/01-app/01-getting-started/
// 10-error-handling.md). Required justification per docs/standards.md.
//
// The field error state has a different job from the office one. A crew standing in a driveway
// with a failed load needs to know two things immediately: (1) work already recorded on this
// device is NOT lost, and (2) they can keep working. Anything they have queued is in the device
// outbox, and saying so is the difference between a crew that carries on and a crew that starts
// writing times on their hand.

import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function TodayError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="px-4 py-8">
      <ErrorState
        title="Couldn’t load today’s route"
        message="Nothing you’ve already recorded on this device is lost — it’s queued and will sync. This is usually signal. Try again, and if it keeps failing call the office for your next stop."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          // 64px, matching the action bar: this is the only control on the screen, and it is
          // being tapped by someone in gloves.
          <RetryButton onClick={reset} variant="accent" size="field-lg" className="px-10 text-xl">
            Try again
          </RetryButton>
        }
      />
    </div>
  )
}
