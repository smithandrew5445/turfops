import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING. Brief here — the page's only async work is one session read — but not skippable: this
// route awaits `getCurrentSession()`, which hits Postgres, and a free-tier database resuming from
// a paused state (CLAUDE.md § portability budget) makes that a visible wait on a cold demo.
//
// A skeleton matching the final layout, never a spinner. The two field shapes are drawn at their
// real 48px height and the submit at its real 64px, so nothing moves under a thumb already
// travelling toward it.

export default function SignInLoading() {
  return (
    <LoadingRegion label="Loading sign in">
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
        <div className="mb-8">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-6 h-7 w-28" />
          <Skeleton className="mt-3 h-4 w-full" />
        </div>

        <div className="space-y-5">
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-touch w-full rounded-sm" />
          </div>
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-touch w-full rounded-sm" />
          </div>
          <Skeleton className="h-touch-xl w-full rounded-sm" />
        </div>

        <div className="mt-8 border-t border-hairline pt-5">
          <Skeleton className="h-4 w-11/12" />
        </div>
      </div>
    </LoadingRegion>
  )
}
