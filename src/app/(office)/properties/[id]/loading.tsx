import { Panel, PanelHeader } from '@/components/ui/panel'
import { LoadingRegion, Skeleton, SkeletonText } from '@/components/ui/skeleton'

// LOADING STATE — skeletons that MATCH THE FINAL LAYOUT, not a spinner (docs/standards.md).
//
// The measurements here are copied from page.tsx on purpose: the same `lg:grid-cols-3`, the
// same panel headers, the same six detail rows, the same four-row thread. That is the whole
// value — the page does not reflow when data lands, so the operator's eye is already in the
// right place. A centred spinner throws that away and tells them nothing about what is coming.

function DetailRowsSkeleton() {
  return (
    <div className="divide-y divide-hairline">
      {['w-16', 'w-24', 'w-20', 'w-28', 'w-24', 'w-20'].map((width, i) => (
        <div key={`detail-${i}`} className="flex items-center justify-between px-4 py-2.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className={`h-3 ${width}`} />
        </div>
      ))}
    </div>
  )
}

function ActivityRowSkeleton({ withPhotos }: { withPhotos: boolean }) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <Skeleton className="mt-1.5 size-2 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-3.5 w-44" />
          <Skeleton className="h-3 w-36" />
        </div>
        <SkeletonText lines={2} className="mt-2" />
        {withPhotos ? (
          <div className="mt-2 flex gap-1.5">
            <Skeleton className="size-14" />
            <Skeleton className="size-14" />
          </div>
        ) : null}
        <Skeleton className="mt-2 h-2.5 w-32" />
      </div>
    </li>
  )
}

export default function PropertyLoading() {
  return (
    <LoadingRegion label="Loading property record">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Skeleton className="h-3 w-28" />
          <Skeleton className="mt-2 h-7 w-64" />
          <Skeleton className="mt-2 h-3 w-72" />
          <div className="mt-2.5 flex gap-1.5">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-5 w-40" />
          </div>
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-32" />
          <Skeleton className="h-11 w-28" />
          <Skeleton className="h-11 w-24" />
        </div>
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <Panel>
            <PanelHeader title="Property details" />
            <DetailRowsSkeleton />
          </Panel>

          {/* The standing-notes panel keeps its amber border while loading. Losing it would
              make the most important block on the screen appear last and unannounced. */}
          <section className="rounded-md border-2 border-note-border bg-note">
            <div className="border-b border-note-border/70 px-4 py-2">
              <Skeleton className="h-3 w-40 bg-note-border/60" />
            </div>
            <div className="space-y-2.5 px-4 py-3">
              {['w-11/12', 'w-4/5', 'w-10/12', 'w-3/4', 'w-9/12'].map((width, i) => (
                <Skeleton key={`note-${i}`} className={`h-3.5 ${width} bg-note-border/60`} />
              ))}
            </div>
          </section>

          <Panel>
            <PanelHeader title="Contact" />
            <div className="space-y-2 px-4 py-3">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3 w-44" />
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-2">
          <Panel>
            <PanelHeader title="Activity — everything on this property" />
            <ol className="divide-y divide-hairline">
              <ActivityRowSkeleton withPhotos />
              <ActivityRowSkeleton withPhotos={false} />
              <ActivityRowSkeleton withPhotos />
              <ActivityRowSkeleton withPhotos={false} />
            </ol>
          </Panel>
        </div>
      </div>
    </LoadingRegion>
  )
}
