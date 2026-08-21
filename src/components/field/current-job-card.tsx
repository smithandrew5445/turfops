import { Navigation } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { formatMinutes } from '@/lib/datetime'
import { cn } from '@/lib/utils'
import type { CurrentVisit, FieldDivision } from './field-view-model'
import { ServiceHoldPanel } from './service-hold-notice'

// THE CURRENT STOP. One job per screen — the crew's question is never "show me the route", it
// is "where am I and what am I doing". Everything else on the page is subordinate to this card.
//
// Density is RESPONSIVE, not a prop: the same markup serves phone, tablet-portrait and
// tablet-landscape, so a rotated tablet cannot land on a layout nobody designed. A `size` prop
// would have forced the page to guess the device, which is what the wireframes' two files
// implied and what one responsive component avoids.
//
// Server Component. Elapsed time is a STATIC string, not a live ticking timer: a per-second
// interval means a client bundle, a wake lock and battery drain, and "running 12 min" answers
// the real question ("am I over?") as well as a stopwatch does. A dead tablet is a crew with no
// software (TURF-007 notes).

const DIVISION_LABEL: Record<FieldDivision, string> = {
  lawncare: 'Lawncare',
  landscape: 'Landscape',
  snow: 'Snow',
  treatment: 'Treatment',
}

export function CurrentJobCard({ visit }: { visit: CurrentVisit }) {
  const isRunning = visit.status === 'in_progress'
  // A hold on a stop nobody has started yet is a "turn around" instruction; on one already
  // underway it is context for finishing up. The card treats only the former as a stop-work state.
  const isHeldBeforeWork = visit.hold !== null && !isRunning && visit.status !== 'complete'

  // 64px, matching Complete. Navigate is the second-most-tapped control in the app — it fires
  // at every single stop, often in winter gloves — so it gets the same target as the action
  // that closes the visit rather than the 56px "large" step (field-scout FINDING 2).
  //
  // Sizing NEVER changes on a held stop — the target stays 64px whatever the account status,
  // because a shrunken control is a mis-tap, not a deterrent. Only the PROMINENCE changes: on a
  // stop the crew has not begun, the solid inverse slab drops to a bordered surface control, so
  // the loudest thing on the screen is the block and not an invitation to drive there.
  const navigateClasses = cn(
    'flex min-h-touch-xl items-center justify-center gap-2 rounded-md px-6 font-display text-lg font-bold',
    isHeldBeforeWork
      ? 'border-2 border-hairline-strong bg-surface text-ink'
      : 'bg-inverse text-ink-inverse',
  )

  return (
    <>
      {/* ABOVE THE CARD, NOT INSIDE IT. The block is not an attribute of the job; it is the answer
          to "am I doing this job", so it reads before the address rather than as one more badge
          beside it. First thing in the DOM too, so a screen reader meets it first. */}
      {visit.hold !== null ? (
        <ServiceHoldPanel hold={visit.hold} className="mb-3" />
      ) : null}

      <section
        aria-labelledby="current-job-heading"
        className={cn(
          'rounded-lg border-2 bg-surface p-4 md:p-5',
          // The border carries the status: hi-vis while the clock is running, plain otherwise.
          // It is the one signal readable at arm's length in direct sun.
          //
          // A held stop does NOT get a danger border here. The panel directly above already owns
          // that colour, and doubling it would make the address itself look like the problem —
          // plus a held in-progress stop must keep its hi-vis running border, because the crew's
          // clock genuinely is still running and that is what the border reports.
          isRunning ? 'border-accent' : 'border-hairline-strong',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Badge tone="accent" size="md" className="md:hidden">
              {DIVISION_LABEL[visit.division]}
            </Badge>
            <Badge tone="accent" size="lg" className="hidden md:inline-flex">
              {DIVISION_LABEL[visit.division]}
            </Badge>
            <h1
              id="current-job-heading"
              className="mt-2 font-display text-2xl font-bold leading-tight tracking-tight text-ink md:text-3xl"
            >
              {visit.addressLine1}
            </h1>
            <p className="text-base text-ink-muted md:text-lg">
              {visit.city}
              <span aria-hidden="true"> · </span>
              {visit.serviceLabel}
              {visit.estimatedMinutes !== null ? (
                <>
                  <span aria-hidden="true"> · </span>
                  {/*
                    CORRECTION 2 (docs/domain-rules.md § CORRECTIONS): explicitly "est.". The crew
                    sees the planning estimate only — the office's average-actual is an analysis
                    figure, and putting it here reframes an estimate as a target the crew is being
                    timed against.
                  */}
                  <span className="tabular">{formatMinutes(visit.estimatedMinutes)} est.</span>
                </>
              ) : null}
            </p>
            {isRunning && visit.startedAtLabel ? (
              <p className="mt-1 font-semibold text-complete-ink">
                <span className="tabular">Started {visit.startedAtLabel}</span>
                {visit.elapsedMinutes !== null ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular">running {formatMinutes(visit.elapsedMinutes)}</span>
                  </>
                ) : null}
              </p>
            ) : (
              <p className="mt-1 font-semibold text-ink-muted">Not started</p>
            )}
          </div>

          {/* Wide viewports put Navigate beside the address; narrow ones drop it full-width below,
              where the thumb already is. An anchor, not a button — it hands off to the native
              maps app, so middle-click and long-press must behave like a link. */}
          <a href={visit.navigationHref} className={cn(navigateClasses, 'hidden md:flex')}>
            <Navigation aria-hidden="true" className="size-6" />
            Navigate
          </a>
        </div>

        <a href={visit.navigationHref} className={cn(navigateClasses, 'mt-4 w-full md:hidden')}>
          <Navigation aria-hidden="true" className="size-6" />
          Navigate here
        </a>
      </section>
    </>
  )
}
