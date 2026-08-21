'use client'

// 'use client' IS MANDATORY HERE. An error.tsx boundary receives `reset` from React and must be
// able to call it on click, which is only possible in a Client Component
// (node_modules/next/dist/docs/01-app/01-getting-started/10-error-handling.md). This is the
// justification docs/standards.md requires: the file is a boundary, not a screen, and ships
// almost no JS.
//
// THIS IS THE OFFICE HOME, so its error state carries more weight than most: it is what an owner
// sees at 6am when the database is asleep — the free Postgres tier pauses on inactivity
// (CLAUDE.md § The portability budget), which makes a cold first request a routine event here
// rather than an exotic failure. So the copy says the work is safe and offers two ways forward,
// not one: retry, and the crew route, which is the other screen that can answer "what is
// happening today" if this one will not load.

import { LinkButton } from '@/components/ui/button'
import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function BoardError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="py-10">
      <ErrorState
        title="Couldn’t load the board"
        message="Today’s stops didn’t come back. This is the database connection, not your data — nothing has been lost, and no visit or invoice has changed. Try again; a first request after a quiet spell can take a moment."
        // error.message is scrubbed to a generic string in production builds by React, so the
        // digest is what actually identifies this failure in the server log.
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
