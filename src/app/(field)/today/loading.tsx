import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING — a skeleton matching the final layout, never a spinner (TURF-007 acceptance
// criteria). On a field screen this matters more than in the office: the crew is standing in a
// driveway on a bad connection, and a layout that settles into place tells them the app is
// working. A centred spinner on a black screen looks like a hang.
//
// The action bar is drawn at full size and in position from the first frame, because the two
// buttons the crew reaches for must never move under a thumb already travelling toward them.

export default function TodayLoading() {
  return (
    <LoadingRegion label="Loading today’s route">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
        <div>
          <Skeleton className="h-3 w-40" />
          <Skeleton className="mt-2 h-6 w-48" />
        </div>
        <div className="flex items-center gap-3">
          <Skeleton className="h-11 w-20" />
          <Skeleton className="h-touch w-28" />
        </div>
      </header>

      <div className="flex pb-40">
        <aside className="hidden w-72 shrink-0 border-r border-hairline bg-sunken px-2 py-3 md:landscape:block lg:w-80">
          <Skeleton className="mx-1 h-3 w-32" />
          <div className="mt-3 space-y-2">
            {Array.from({ length: 7 }, (_, i) => (
              <Skeleton key={`pane-${i}`} className="h-[60px] w-full rounded-md" />
            ))}
          </div>
        </aside>

        <div className="min-w-0 flex-1 px-4 py-4 md:px-5">
          {/* Current job card, at its real height so the address does not jump. */}
          <div className="rounded-lg border-2 border-hairline-strong bg-surface p-4 md:p-5">
            <Skeleton className="h-6 w-24" />
            <Skeleton className="mt-2.5 h-8 w-64" />
            <Skeleton className="mt-2 h-4 w-56" />
            <Skeleton className="mt-2 h-4 w-44" />
            <Skeleton className="mt-4 h-touch-lg w-full rounded-md" />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            {/* The amber standing-notes slab keeps its border while loading: the most important
                block on the screen must not appear last and unannounced. */}
            <div className="rounded-lg border-[3px] border-note-border bg-note">
              <div className="border-b border-note-border/70 px-4 py-2.5">
                <Skeleton className="h-3.5 w-56 bg-note-border/60" />
              </div>
              <div className="space-y-3 px-4 py-3.5">
                {['w-11/12', 'w-10/12', 'w-4/5', 'w-3/4', 'w-9/12'].map((width, i) => (
                  <Skeleton key={`fnote-${i}`} className={`h-5 ${width} bg-note-border/60`} />
                ))}
              </div>
            </div>

            <div className="space-y-4">
              <div className="rounded-lg border border-hairline bg-surface p-4">
                <Skeleton className="h-3 w-32" />
                <div className="mt-3 space-y-2.5">
                  {Array.from({ length: 4 }, (_, i) => (
                    <Skeleton key={`scope-${i}`} className="h-touch w-full" />
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-hairline bg-surface p-4">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="mt-3 h-5 w-full" />
                <Skeleton className="mt-1.5 h-5 w-4/5" />
                <div className="mt-3 flex gap-2">
                  <Skeleton className="size-20 rounded-md" />
                  <Skeleton className="size-20 rounded-md" />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5">
            <Skeleton className="h-3 w-24" />
            <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={`preset-${i}`} className="h-touch rounded-md" />
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t-2 border-hairline bg-canvas px-3 py-3">
        <div className="mx-auto flex max-w-4xl gap-2.5">
          <Skeleton className="h-touch-xl flex-1 rounded-md" />
          <Skeleton className="h-touch-xl w-32 rounded-md sm:w-36" />
        </div>
      </div>
    </LoadingRegion>
  )
}
