import { PropertyFormSkeleton } from '@/components/office/property-form-skeleton'
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING for the create route. This page awaits the customer list before it can render the account
// picker, so the wait is real and gets a skeleton rather than a blank screen.

export default function NewPropertyLoading() {
  return (
    <LoadingRegion label="Loading the property form">
      <Skeleton className="h-3 w-20" />
      <Skeleton className="mt-2 h-8 w-56" />
      <Skeleton className="mt-2 h-4 w-full max-w-prose" />
      <PropertyFormSkeleton />
    </LoadingRegion>
  )
}
