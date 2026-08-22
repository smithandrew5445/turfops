import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING — a skeleton matching the final layout, never a spinner (docs/standards.md § React).
// The heading, the summary line, the table and the form block are drawn at their real heights so the
// form does not jump down the page when the history lands under it.

export default function AssignmentHistoryLoading() {
  return (
    <LoadingRegion label="Loading assignment history">
      <Skeleton className="h-4 w-40" />
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Skeleton className="h-8 w-56" />
          <Skeleton className="mt-2 h-4 w-96" />
        </div>
        <Skeleton className="h-11 w-40 rounded-sm" />
      </div>

      <Skeleton className="mt-4 h-6 w-72" />

      {/* Four rows is the seeded median once gaps are counted — enough that the block does not
          collapse and shove the form upward. */}
      <div className="mt-4 space-y-2 rounded-md border border-hairline bg-surface px-3 py-3">
        <Skeleton className="h-4 w-full" />
        {Array.from({ length: 4 }, (_, row) => (
          <Skeleton key={`row-${row}`} className="h-9 w-full" />
        ))}
      </div>

      <div className="mt-8 space-y-4 rounded-md border border-hairline bg-surface px-4 py-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-11 w-full max-w-xl rounded-sm" />
        <Skeleton className="h-11 w-full max-w-xl rounded-sm" />
        <Skeleton className="h-16 w-full max-w-xl rounded-sm" />
        <Skeleton className="h-11 w-36 rounded-sm" />
      </div>
    </LoadingRegion>
  )
}
