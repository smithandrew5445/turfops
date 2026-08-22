import { PropertyFormSkeleton } from '@/components/office/property-form-skeleton'
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING for the edit route. Two queries are awaited in parallel (the row and the account list), so
// the skeleton stands in for a real wait.
//
// The breadcrumb bar is drawn at its real height even though its text is the address we do not have
// yet — omitting it would shift the whole form up and then down again when the data lands.

export default function EditPropertyLoading() {
  return (
    <LoadingRegion label="Loading the property">
      <Skeleton className="h-3 w-44" />
      <Skeleton className="mt-2 h-8 w-64" />
      <Skeleton className="mt-2 h-4 w-full max-w-prose" />
      <PropertyFormSkeleton />
    </LoadingRegion>
  )
}
