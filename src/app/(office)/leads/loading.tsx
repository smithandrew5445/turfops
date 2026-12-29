import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

export default function LeadsLoading() {
  return (
    <LoadingRegion label="Loading leads">
      <Skeleton className="h-9 w-32" />
      <Skeleton className="mt-6 h-11 max-w-xl rounded-sm" />
      <div className="mt-6 rounded-md border border-hairline-strong bg-surface">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="border-t border-hairline px-4 py-3 first:border-t-0">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="mt-1.5 h-4 w-72" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}
