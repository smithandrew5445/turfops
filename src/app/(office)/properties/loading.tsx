import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// Drawn at the real heights, so the search box and the tabs do not move under the pointer when the
// rows land.

export default function PropertiesLoading() {
  return (
    <LoadingRegion label="Loading properties">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Skeleton className="h-9 w-44" />
        <Skeleton className="h-11 w-36 rounded-sm" />
      </div>
      <Skeleton className="mt-4 h-5 w-32" />
      <Skeleton className="mt-1 h-11 max-w-xl rounded-sm" />
      <div className="mt-4 flex h-11 items-center gap-6 border-b border-hairline-strong">
        {['w-24', 'w-20', 'w-40'].map((width) => (
          <Skeleton key={width} className={`h-5 ${width}`} />
        ))}
      </div>
      <div className="mt-4 rounded-md border border-hairline-strong bg-surface">
        <div className="h-10" />
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="border-t border-hairline px-4 py-3">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="mt-1.5 h-4 w-36" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}
