'use client'

// 'use client' IS MANDATORY HERE. An error.tsx boundary receives `reset` from React and must be
// able to call it on click, which is only possible in a Client Component (node_modules/next/dist/
// docs/01-app/01-getting-started/10-error-handling.md). This is the justification
// docs/standards.md requires — the file is a boundary, not a screen, and ships almost no JS.
//
// SCOPED TO THE EQUIPMENT SEGMENT, so it also covers /equipment/new and /equipment/[id]/edit — a
// failed form load and a failed list load are the same class of failure here (the connection), and
// the message below is true of both.

import { LinkButton } from '@/components/ui/button'
import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function EquipmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load the equipment list"
        // error.message is scrubbed to a generic string in production builds by React, so the
        // digest is what actually identifies this failure in the server log.
        message="The fleet record didn’t come back. This is usually the database connection, not your data — no machine has been lost or changed. Try again, or work from today’s route in the meantime."
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          <div className="flex flex-wrap justify-center gap-2">
            {/* reset() re-renders the segment rather than reloading the page, so the app shell and
                scroll position survive. */}
            <RetryButton onClick={reset} variant="primary">
              Try again
            </RetryButton>
            <LinkButton href="/today" variant="outline" size="lg">
              Today’s route
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
