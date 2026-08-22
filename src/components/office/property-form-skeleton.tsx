import { Skeleton } from '@/components/ui/skeleton'

// The loading shape of PropertyForm, shared by both write routes so neither can drift from the form
// it stands in for.
//
// A SKELETON MATCHING THE FINAL LAYOUT, never a spinner (docs/standards.md § React). The four
// fieldsets are drawn at their real heights and in their real order, so the fields do not shove the
// submit button down the page when they land — the operator is already aiming at the account picker
// while this renders.
//
// `aria-hidden`, and the LoadingRegion wrapper in each route's loading.tsx carries the announcement.
// Nineteen skeleton bars announced individually would be noise.
export function PropertyFormSkeleton() {
  return (
    <div aria-hidden="true" className="mt-6 max-w-2xl space-y-6">
      {/* Field counts per fieldset: where it is (6), what it is (3), access (4), crew notes (4). */}
      {[6, 3, 4, 4].map((fieldCount, group) => (
        <div
          key={`group-${group}`}
          className="space-y-4 rounded-md border border-hairline px-4 py-4"
        >
          <Skeleton className="h-4 w-40" />
          {Array.from({ length: fieldCount }, (_, field) => (
            <div key={`field-${group}-${field}`} className="space-y-1.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-12 w-full rounded-sm" />
            </div>
          ))}
        </div>
      ))}

      <div className="flex gap-3">
        <Skeleton className="h-12 w-40 rounded-sm" />
        <Skeleton className="h-12 w-24 rounded-sm" />
      </div>
    </div>
  )
}
