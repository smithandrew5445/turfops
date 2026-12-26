import { LoadingRegion, Skeleton, SkeletonText } from '@/components/ui/skeleton'

// Same columns, same order and same boxes as page.tsx, so nothing moves when the record lands. The
// crew notes keep their amber while loading: losing it would make the most important block on the
// screen appear last and unannounced.

function VisitRowSkeleton() {
  return (
    <li className="flex gap-3 px-4 py-3">
      <Skeleton className="mt-2 size-2.5 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-4 w-40" />
        </div>
        <SkeletonText lines={2} className="mt-2" />
      </div>
    </li>
  )
}

export default function PropertyLoading() {
  return (
    <LoadingRegion label="Loading property record">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Skeleton className="h-9 w-72" />
          <Skeleton className="mt-2 h-4 w-80" />
          <Skeleton className="mt-3 h-5 w-96 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-40" />
          <Skeleton className="h-11 w-24" />
        </div>
      </div>

      <div className="mt-6 grid gap-x-8 gap-y-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-1">
          <div className="rounded-md border-2 border-note-border bg-note">
            <div className="border-b border-note-border/70 px-4 py-2">
              <Skeleton className="h-5 w-24 bg-note-border/60" />
            </div>
            <div className="space-y-2.5 px-4 py-3">
              {['w-11/12', 'w-4/5', 'w-10/12', 'w-3/4'].map((width) => (
                <Skeleton key={width} className={`h-4 ${width} bg-note-border/60`} />
              ))}
            </div>
          </div>
          <div>
            <Skeleton className="h-5 w-32" />
            <div className="mt-1 divide-y divide-hairline border-y border-hairline-strong">
              {['w-16', 'w-24', 'w-40', 'w-28'].map((width) => (
                <div key={width} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-2.5">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className={`h-4 ${width}`} />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-2">
          <Skeleton className="h-7 w-20" />
          <ol className="mt-3 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
            <VisitRowSkeleton />
            <VisitRowSkeleton />
            <VisitRowSkeleton />
            <VisitRowSkeleton />
          </ol>
        </div>
      </div>
    </LoadingRegion>
  )
}
