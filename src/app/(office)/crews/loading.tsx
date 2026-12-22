import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

export default function CrewsLoading() {
  return (
    <LoadingRegion label="Loading crews">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="mt-2 h-4 w-96 max-w-full" />
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {['first', 'second'].map((card) => (
          <div key={card} className="rounded-md border border-hairline bg-surface px-4 py-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-3 h-4 w-40" />
            <Skeleton className="mt-4 h-5 w-48" />
            <Skeleton className="mt-4 h-5 w-48" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}
