import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING — a skeleton matching the final layout, never a spinner (docs/standards.md § React).
// The filter bar and the table header are drawn at their real heights so the rows do not shove the
// controls down the page when they land; the office user is aiming at a filter chip while this
// renders.

export default function EquipmentLoading() {
  return (
    <LoadingRegion label="Loading equipment">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-2 h-4 w-96" />
        </div>
        <Skeleton className="h-11 w-36 rounded-sm" />
      </div>

      {/* Two filter groups — Status has five chips, Kind has six including "All kinds". */}
      <div className="mt-4 space-y-2.5 rounded-md border border-hairline bg-surface px-4 py-3">
        {[5, 6].map((chips, group) => (
          <div key={`group-${group}`} className="flex flex-wrap items-center gap-1.5">
            <Skeleton className="h-3 w-12" />
            {Array.from({ length: chips }, (_, i) => (
              <Skeleton key={`chip-${group}-${i}`} className="h-7 w-24 rounded-sm" />
            ))}
          </div>
        ))}
      </div>

      <Skeleton className="mt-3 h-4 w-48" />

      <div className="mt-4 overflow-hidden rounded-md border border-hairline bg-surface">
        <div className="flex gap-3 border-b border-hairline bg-sunken px-3 py-2.5">
          {['w-20', 'w-16', 'w-14', 'w-16', 'w-16', 'w-12'].map((width, i) => (
            <Skeleton key={`head-${i}`} className={`h-3 ${width}`} />
          ))}
        </div>
        {/* Sixteen rows: the real fleet size today, so the scrollbar does not jump once the rows
            arrive. This table grows by a machine or two a year, not by hundreds. */}
        {Array.from({ length: 16 }, (_, i) => (
          <div key={`row-${i}`} className="border-b border-hairline px-3 py-2.5 last:border-0">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="mt-1.5 h-3 w-28" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}
