import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING — a skeleton matching the final layout, never a spinner (docs/standards.md § React).
// The search box and the chip row are drawn at their real heights so the rows do not shove the
// controls down the page when they land; the operator is aiming at the search field while this
// renders, and a jump costs them the click.

export default function CustomersLoading() {
  return (
    <LoadingRegion label="Loading customers">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-2 h-4 w-96" />
        </div>
        <Skeleton className="h-11 w-36 rounded-sm" />
      </div>

      <div className="mt-4 space-y-3 rounded-md border border-hairline bg-surface px-4 py-3">
        {/* The search row: label, input, button. */}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="mt-1 h-9 w-full rounded-sm" />
          </div>
          <Skeleton className="h-9 w-20 rounded-sm" />
        </div>
        {/* Four standing chips — all, active, suspended, closed. */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Skeleton className="h-3 w-16" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={`chip-${i}`} className="h-7 w-24 rounded-sm" />
          ))}
        </div>
      </div>

      <Skeleton className="mt-3 h-4 w-64" />

      <div className="mt-4 overflow-hidden rounded-md border border-hairline bg-surface">
        <div className="flex gap-3 border-b border-hairline bg-sunken px-3 py-2.5">
          {['w-20', 'w-16', 'w-20', 'w-16'].map((width, i) => (
            <Skeleton key={`head-${i}`} className={`h-3 ${width}`} />
          ))}
        </div>
        {/* Ten rows: the whole book of business today, so the scrollbar does not appear and vanish
            once the real rows arrive. */}
        {Array.from({ length: 10 }, (_, i) => (
          <div key={`row-${i}`} className="border-b border-hairline px-3 py-2.5 last:border-0">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="mt-1.5 h-3 w-32" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}
