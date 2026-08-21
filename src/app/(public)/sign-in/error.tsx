'use client'

// 'use client' IS MANDATORY for an error.tsx boundary: React hands it a `reset` callback and the
// component must be able to invoke it (node_modules/next/dist/docs/01-app/01-getting-started/
// 10-error-handling.md). Required justification per docs/standards.md.
//
// WHAT REACHES THIS BOUNDARY, and why it is not the wrong password. A failed credential is a
// Result, not a throw (ADR-0003 § 1) — it renders inline in the form and never gets here. This
// boundary catches the UNEXPECTED: a dead database on the session read, a missing AUTH_SECRET, a
// paused free-tier Postgres. That distinction is why the copy says "this is not your password"
// out loud: someone locked out at 4am who reads a generic error will otherwise spend ten minutes
// retyping a password that was correct the first time.

import { ErrorState, RetryButton } from '@/components/ui/error-state'

export default function SignInError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <main id="public-main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
      <ErrorState
        title="Couldn’t load sign in"
        message="This isn’t your password — something on our side failed to load. Try again; if it keeps failing the app itself is down, not your account."
        // `error.digest` only. NEVER `error.message`: an exception thrown on this route can carry
        // a connection string or a secret-validation message, and this boundary renders to an
        // unauthenticated visitor (docs/security-baseline.md § 3 — never leak internals).
        code={error.digest ? `digest ${error.digest}` : undefined}
        retry={
          // 64px and hi-vis: the only control on the screen, tapped in gloves, matching the
          // submit button it stands in for.
          <RetryButton onClick={reset} variant="accent" size="field-lg" className="px-10 text-xl">
            Try again
          </RetryButton>
        }
      />
    </main>
  )
}
