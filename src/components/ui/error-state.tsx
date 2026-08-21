import { cn } from '@/lib/utils'
import { Button } from './button'

// The error state's job is to offer a way FORWARD, so `retry` is required — either a
// Server-Action form (progressive, works without JS) or an error-boundary reset callback.
// `code` is rendered small and monospaced: it is the string the operator reads down the
// phone, and hiding it turns a two-minute diagnosis into a screenshot hunt.
//
// AppError.message from src/lib/result.ts is already safe to show a user (ADR-0003), so it
// is passed straight through rather than replaced with "Something went wrong".

export type ErrorStateProps = {
  title?: string
  message: string
  code?: string
  retry: React.ReactNode
  className?: string
}

export function ErrorState({
  title = 'That did not load',
  message,
  code,
  retry,
  className,
}: ErrorStateProps) {
  return (
    <div
      // `alert` rather than `status`: a failed load must interrupt, because the user is
      // otherwise left waiting on content that is never coming.
      role="alert"
      className={cn(
        'flex flex-col items-center border border-danger/40 bg-danger-soft px-6 py-10 text-center',
        className,
      )}
    >
      <p className="font-display text-base font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-md text-sm text-ink-muted">{message}</p>
      <div className="mt-5">{retry}</div>
      {code ? <p className="mt-4 font-mono text-xs text-ink-subtle">{code}</p> : null}
    </div>
  )
}

/**
 * The retry control for an `error.tsx` boundary. Client-only by necessity: `reset` is a
 * function handed to a client boundary by React, and a Server Component cannot call it.
 */
export function RetryButton(props: React.ComponentProps<typeof Button>) {
  return <Button variant="outline" size="lg" {...props} />
}
