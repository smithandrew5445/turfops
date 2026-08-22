import { CustomerFormSkeleton } from '@/components/office/customer-form-skeleton'
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING for the edit route. This page awaits the customer row before it can populate a single
// field, so the wait is real and gets a skeleton rather than a blank screen.

export default function EditCustomerLoading() {
  return (
    <LoadingRegion label="Loading the customer form">
      <Skeleton className="h-3 w-32" />
      <Skeleton className="mt-2 h-8 w-64" />
      <Skeleton className="mt-2 h-4 w-full max-w-prose" />
      <CustomerFormSkeleton />
    </LoadingRegion>
  )
}
