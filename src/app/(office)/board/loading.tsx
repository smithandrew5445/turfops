import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING — a skeleton matching the final layout, never a spinner (docs/standards.md § React).
//
// Drawn at the real heights and in the real 2/1 column split, because this is the screen an office
// user opens first every morning: it is the app's first impression, and a layout that reflows once
// the rows land is the moment a demo looks unfinished. The two crew panels and five rows each are
// the seeded shape (11 stops across two crews) — close enough that the scrollbar does not jump.
//
// The attention panels are deliberately NOT skeletoned. They render nothing on a clean day, so
// drawing placeholders for them would promise two panels that then vanish — which reads as content
// that failed to load rather than as good news.

export default function BoardLoading() {
  return (
    <LoadingRegion label="Loading the board">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-2 h-4 w-56" />
        </div>
        <div className="text-right">
          <Skeleton className="ml-auto h-3 w-28" />
          <Skeleton className="mt-2 ml-auto h-9 w-36" />
        </div>
      </div>

      <div className="mt-5 grid items-start gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {[0, 1].map((crew) => (
            <div key={`crew-${crew}`} className="rounded-md border border-hairline bg-surface">
              <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-5 w-16 rounded-sm" />
              </div>
              <div className="border-b border-hairline px-4 py-2.5">
                <Skeleton className="h-5 w-64" />
              </div>
              {Array.from({ length: 5 }, (_, row) => (
                <div key={`row-${crew}-${row}`} className="border-b border-hairline px-4 py-2.5 last:border-0">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="mt-1.5 h-3 w-64" />
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="rounded-md border border-hairline bg-surface">
          <div className="border-b border-hairline px-4 py-2.5">
            <Skeleton className="h-3.5 w-32" />
          </div>
          <div className="px-4 py-3">
            <Skeleton className="h-8 w-32" />
            <Skeleton className="mt-2 h-3.5 w-40" />
          </div>
        </div>
      </div>
    </LoadingRegion>
  )
}
