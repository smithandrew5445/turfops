import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// An article loading. Its own file rather than inheriting the index's, because the shapes differ enough
// to matter — a list of tappable rows versus a column of prose — and the whole point of a skeleton is
// that it predicts where the content lands.
//
// See `../loading.tsx` for why these files exist at all: without them the binder inherited the ROUTE
// sheet's skeleton, action bar included, and promised a screen that was never going to arrive.
export default function FieldInfoArticleLoading() {
  return (
    <LoadingRegion label="Loading article">
      <main className="px-4 py-5">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="mt-2 h-8 w-3/4" />
        <Skeleton className="mt-2 h-5 w-1/2" />

        <div className="mt-6 space-y-3">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-5/6" />
          <Skeleton className="mt-6 h-5 w-full" />
          <Skeleton className="h-5 w-4/5" />
        </div>
      </main>
    </LoadingRegion>
  )
}
