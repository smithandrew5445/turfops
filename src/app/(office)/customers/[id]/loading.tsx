import { Panel, PanelHeader } from '@/components/ui/panel'
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton'

// LOADING — skeletons that MATCH THE FINAL LAYOUT, not a spinner (docs/standards.md § React).
//
// The measurements are copied from page.tsx on purpose: the same `lg:grid-cols-3`, the same two
// left-column panels, the same property list on the right. That is the whole value — the record does
// not reflow when data lands, so the operator's eye is already where the answer will appear.

export default function CustomerLoading() {
  return (
    <LoadingRegion label="Loading customer record">
      <Skeleton className="h-3 w-24" />

      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="h-6 w-20" />
          </div>
          <Skeleton className="mt-2 h-3 w-64" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-36" />
          <Skeleton className="h-11 w-32" />
        </div>
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <Panel>
            <PanelHeader title="Contact" />
            <div className="space-y-2 px-4 py-3">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3 w-44" />
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Billing" />
            <div className="space-y-2 px-4 py-3">
              {['w-24', 'w-20', 'w-28'].map((width, i) => (
                <div key={`billing-${i}`} className="flex items-center justify-between">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className={`h-3 ${width}`} />
                </div>
              ))}
              <div className="border-t border-hairline pt-3">
                <Skeleton className="h-3 w-28" />
                <Skeleton className="mt-1.5 h-3 w-40" />
                <Skeleton className="mt-1 h-3 w-32" />
              </div>
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-2">
          <Panel>
            <PanelHeader title="Properties" />
            {/* Three rows: the largest account on the books (an HOA), so the panel does not grow
                past the fold once the real rows land. */}
            {Array.from({ length: 3 }, (_, i) => (
              <div key={`property-${i}`} className="border-b border-hairline px-4 py-3 last:border-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="mt-1.5 h-3 w-36" />
                  </div>
                  <Skeleton className="h-3 w-28" />
                </div>
              </div>
            ))}
          </Panel>
        </div>
      </div>
    </LoadingRegion>
  )
}
