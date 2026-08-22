import { Skeleton } from '@/components/ui/skeleton'

// The loading shape of CustomerForm, shared by both write routes so neither can drift from the form it
// stands in for.
//
// A SKELETON MATCHING THE FINAL LAYOUT, never a spinner (docs/standards.md § React). The three
// top-level fields and the four fieldsets are drawn at their real heights and in their real order, so
// the fields do not shove the submit button down the page when they land.
//
// `aria-hidden`, and the LoadingRegion wrapper in each route's loading.tsx carries the announcement.
// Sixteen skeleton bars announced individually would be noise.
export function CustomerFormSkeleton() {
  return (
    <div aria-hidden="true" className="mt-6 max-w-2xl space-y-6">
      {/* Name, kind of account, standing — the three ungrouped fields at the top. */}
      {Array.from({ length: 3 }, (_, field) => (
        <div key={`top-${field}`} className="space-y-1.5">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-12 w-full rounded-sm" />
        </div>
      ))}

      {/* Field counts per fieldset: who we contact (3), billing address (5), how they pay (4). */}
      {[3, 5, 4].map((fieldCount, group) => (
        <div
          key={`group-${group}`}
          className="space-y-4 rounded-md border border-hairline px-4 py-4"
        >
          <Skeleton className="h-4 w-36" />
          {Array.from({ length: fieldCount }, (_, field) => (
            <div key={`field-${group}-${field}`} className="space-y-1.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-12 w-full rounded-sm" />
            </div>
          ))}
        </div>
      ))}

      <div className="flex gap-3">
        <Skeleton className="h-12 w-44 rounded-sm" />
        <Skeleton className="h-12 w-24 rounded-sm" />
      </div>
    </div>
  )
}
