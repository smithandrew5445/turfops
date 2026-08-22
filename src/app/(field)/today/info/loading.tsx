import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING, FOR THE BINDER RATHER THAN THE ROUTE.
//
// THIS FILE EXISTS BECAUSE OF A REAL DEFECT, not for symmetry. `loading.tsx` applies to a route and
// everything nested under it, so without this file `/today/info` inherited `today/loading.tsx` — and a
// crew opening the shop binder was shown a skeleton of the ROUTE SHEET, complete with a fake action bar
// where Complete and Skip live. A skeleton that promises the wrong screen is worse than a spinner: the
// crew reaches for a button that is never going to appear.
//
// Skeleton rather than a spinner, for the reason the route's own loading state gives: on a bad
// connection in a driveway, a layout settling into place reads as working where a centred spinner on a
// black screen reads as a hang.
export default function FieldInfoLoading() {
  return (
    <LoadingRegion label="Loading shop info">
      <main className="px-4 py-5">
        <div className="flex items-baseline justify-between gap-3">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-11 w-32" />
        </div>

        {/* Two categories with a couple of articles each — the shape of a small binder, so the real
            content lands close to where the skeleton drew it. */}
        <div className="mt-5 space-y-7">
          {[0, 1].map((section) => (
            <div key={section}>
              <Skeleton className="h-3 w-24" />
              <div className="mt-2 space-y-2">
                <Skeleton className="h-touch-lg w-full" />
                <Skeleton className="h-touch-lg w-full" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </LoadingRegion>
  )
}
