import Link from 'next/link'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { FieldDivision, RouteStop } from './field-view-model'

// The route, as a list of stops. Server Component: it is links and text.
//
// `variant` is layout, not a different component — the phone's "Up next" and the tablet's
// landscape route pane render the same rows at different densities, so a stop can never look
// like two different things depending on which device the crew grabbed.

const DIVISION_ROW: Record<FieldDivision, string> = {
  lawncare: 'bg-surface',
  // A mulch install among nine mows must be visibly not-a-mow: different truck, different
  // materials, three hours instead of forty minutes.
  landscape: 'bg-landscape-soft',
  snow: 'bg-snow-soft',
  treatment: 'bg-landscape-soft',
}

function StopRow({ stop, variant }: { stop: RouteStop; variant: 'pane' | 'list' }) {
  const isDone = stop.status === 'complete'
  const isCurrent = stop.status === 'in_progress'
  const isSkipped = stop.status === 'skipped'

  return (
    <li>
      <Link
        href={`/today?stop=${stop.sequence}`}
        aria-current={isCurrent ? 'step' : undefined}
        className={cn(
          'flex min-h-touch-lg items-center gap-3 rounded-md px-3',
          DIVISION_ROW[stop.division],
          isDone && 'opacity-55',
          isCurrent && 'border-2 border-accent bg-surface',
          isSkipped && 'border border-skipped bg-skipped-soft',
          variant === 'pane' && 'min-h-[60px]',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold',
            isCurrent
              ? 'bg-accent text-accent-ink'
              : isDone
                ? 'bg-complete text-ink-inverse'
                : isSkipped
                  ? 'bg-skipped text-ink-inverse'
                  : 'bg-sunken text-ink',
          )}
        >
          {isDone ? <Check className="size-5" /> : stop.sequence}
        </span>
        <span className="min-w-0 flex-1">
          {/* The status is stated in text for screen readers, since the pill and the border
              carry it visually. */}
          <span className="sr-only">
            Stop {stop.sequence}, {stop.status.replace('_', ' ')}:{' '}
          </span>
          <span
            className={cn(
              'block truncate font-semibold text-ink',
              variant === 'list' ? 'text-lg' : 'text-base',
            )}
          >
            {stop.addressLine1}
          </span>
          <span className="block truncate text-sm text-ink-muted">
            {stop.skipLabel ? (
              <span className="text-skipped-ink">{stop.skipLabel}</span>
            ) : (
              <>
                {stop.serviceLabel}
                {stop.contextLabel ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    {/*
                      CORRECTION 1: drive time appears HERE and nowhere else. It is a property
                      of this stop's position in today's sequence — reorder the route and it
                      changes — which is exactly why it was removed from the property record.
                    */}
                    <span className="tabular">{stop.contextLabel}</span>
                  </>
                ) : null}
              </>
            )}
          </span>
        </span>
      </Link>
    </li>
  )
}

export function RouteList({
  stops,
  heading,
  variant = 'list',
  className,
}: {
  stops: readonly RouteStop[]
  /** Doubles as the nav's accessible name, so it must be unique on the page. */
  heading: string
  variant?: 'pane' | 'list'
  className?: string
}) {
  // Derived from the heading rather than the variant. The route sheet renders a second
  // `variant="list"` route alongside the inline "Up next" one, and an id built from `variant`
  // collided — duplicate DOM ids make aria-labelledby resolve to whichever element came first,
  // so one of the two navs announced the wrong heading. Slugifying the heading keeps this a
  // Server Component; useId would force 'use client' on a component that renders only links.
  const headingId = `route-${heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
  return (
    <nav aria-labelledby={headingId} className={className}>
      <h2
        id={headingId}
        className="px-1 font-display text-sm font-bold tracking-wide text-ink-muted uppercase"
      >
        {heading}
      </h2>
      {stops.length === 0 ? (
        <p className="mt-2 px-1 text-base text-ink-muted">
          Nothing else on the route today — you’re done once this stop is closed out.
        </p>
      ) : (
        <ol className="mt-2 space-y-2">
          {stops.map((stop) => (
            <StopRow key={stop.visitId} stop={stop} variant={variant} />
          ))}
        </ol>
      )}
    </nav>
  )
}
