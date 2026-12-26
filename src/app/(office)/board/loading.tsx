import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// Drawn in the real layout (timeline, two crew columns, narrow side column) because this is the
// screen an office user opens first, and a reflow when the rows land makes the app look unfinished.
//
// The attention strips are deliberately NOT skeletoned. They render nothing on a clean day, so a
// placeholder would promise something that then vanishes.
export default function BoardLoading() {
  return (
    <LoadingRegion label="Loading the board">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-2 h-4 w-56" />
        </div>
        <Skeleton className="h-14 w-36" />
      </div>

      <div className="mt-5 space-y-3 border-y border-hairline-strong py-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>

      <div className="mt-6 grid items-start gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
          {[0, 1].map((crew) => (
            <div key={`crew-${crew}`}>
              <Skeleton className="h-7 w-24" />
              <Skeleton className="mt-1 h-4 w-48" />
              <div className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
                {Array.from({ length: 5 }, (_, row) => (
                  <div key={`row-${crew}-${row}`} className="px-3 py-2">
                    <Skeleton className="h-6 w-48" />
                    <Skeleton className="mt-1 h-4 w-36" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="mt-2 h-10 w-40" />
          <Skeleton className="mt-2 h-4 w-44" />
        </div>
      </div>
    </LoadingRegion>
  )
}
