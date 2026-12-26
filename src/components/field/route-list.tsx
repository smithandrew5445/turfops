'use client'

// The route, as a list of stops.
//
// 'use client' JUSTIFIED (TURF-013), and it is a downgrade from a Server Component made
// deliberately. A stop's rendered status is the server's status overlaid with the DEVICE's outbox,
// and the outbox exists only in the browser. The alternative — a server-rendered list with a
// client overlay wrapper per row — was tried and is worse: it needs a second component per row and
// a context to thread the visit id, for the same bundle cost, on a list that is already inside a
// page whose action bar is a client island regardless.
//
// `variant` is layout, not a different component — the phone's "Up next" and the tablet's
// landscape route pane render the same rows at different densities, so a stop can never look
// like two different things depending on which device the crew grabbed.

import { AlertTriangle, Ban, Check, KeyRound, MountainSnow, PawPrint, Snowflake } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { FieldDivision, RouteStop } from './field-view-model'
import { openStop, useRoute } from './route-provider'
import { stopHref } from './stop-selection'
import { useVisitProgress, type VisitProgress } from './use-visit-progress'
import { ServiceHoldRowLabel } from './service-hold-notice'
import { UnsentWorkNotice } from './unsent-work-notice'

const DIVISION_ROW: Record<FieldDivision, string> = {
  lawncare: 'bg-surface',
  // A mulch install among nine mows must be visibly not-a-mow: different truck, different
  // materials, three hours instead of forty minutes.
  landscape: 'bg-landscape-soft',
  snow: 'bg-snow-soft',
  treatment: 'bg-landscape-soft',
}

/**
 * THE SAME GLYPHS THE STANDING-NOTES PANEL USES, deliberately (TURF-028 (c)).
 *
 * A snowflake on the route list and a snowflake on the stop detail have to mean the same thing, or
 * the marker teaches the crew nothing and has to be decoded twice. The words are for screen readers
 * and are phrased as the flag, not as an instruction — the row has no room to say what to do about it,
 * and a truncated instruction is worse than a label that sends them into the stop.
 */
const FLAG_ROW_META: Record<
  NonNullable<RouteStop['flags'][number]>,
  { Icon: typeof KeyRound; label: string }
> = {
  access_code: { Icon: KeyRound, label: 'access code needed' },
  animal_warning: { Icon: PawPrint, label: 'animal on site' },
  no_salt: { Icon: Snowflake, label: 'no salt' },
  no_pile: { Icon: MountainSnow, label: 'snow pile restriction' },
}

function StopRow({
  stop,
  variant,
  progress,
  isOnScreen,
  onOpen,
}: {
  stop: RouteStop
  variant: 'pane' | 'list'
  /** Null until the device queue has been read. The row renders WITHOUT a status marker rather
   *  than with the server's — see useVisitProgress for why one wrong frame is unacceptable. */
  progress: VisitProgress | null
  isOnScreen: boolean
  onOpen?: () => void
}) {
  const status = progress?.status ?? stop.status
  const marker = progress?.marker ?? 'none'
  const isBlocked = marker === 'blocked' && progress?.blockedReason !== 'superseded'

  const isDone = status === 'complete'
  const isCurrent = status === 'in_progress'
  const isSkipped = status === 'skipped'

  // THE HOLD, ON THE ROW — the earliest point the crew can be told (roadmap Slice 2). A block that
  // only appears once the stop is open has already failed: the crew drove there and unloaded.
  //
  // Suppressed on a stop that is already closed out, because there the hold is HISTORY, not an
  // instruction — dressing a finished row in stop-work red re-raises a decision nobody has to make
  // again. And `isBlocked` wins the marker outright: "your work didn't save" is about the crew's own
  // record and is the one thing on this screen more urgent than an account status, so it is never
  // competed with. The hold still shows in the row's subtext in that case.
  const isHeld = stop.hold !== null && !isDone && !isSkipped && !isBlocked

  // FLAGS ARE FOR WORK THE CREW IS ABOUT TO DO. Suppressed on a row that is finished, skipped, held or
  // failed-to-save, for the same reason the hold is suppressed on a closed-out row: those rows are
  // either history or are asking one specific question, and a gate code is irrelevant to a stop the
  // crew must not work. On a blocked row it would compete with "your work didn't save", which this
  // screen never competes with.
  const flags = isDone || isSkipped || isHeld || isBlocked ? [] : stop.flags

  return (
    <li>
      {/* A plain anchor: a <Link> would fetch, and the stop is already on this page. */}
      <a
        href={stopHref(stop.visitId)}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onOpen?.()
          openStop(stop.visitId)
        }}
        aria-current={isCurrent ? 'step' : isOnScreen ? 'page' : undefined}
        className={cn(
          'flex min-h-touch-lg items-center gap-3 rounded-md px-3',
          DIVISION_ROW[stop.division],
          // QUEUED IS QUIET: the done treatment, plus a dashed outline you notice only if you look
          // for it. On a rural route most writes are queued for minutes at a time, so a loud marker
          // here would be the normal case shouting and would train the crew to ignore the strip.
          // 80%, not 55%: at 55% a done stop's muted text fell under WCAG AA's 4.5:1 (axe,
          // 2026-12-22). A finished stop recedes; it must still be readable in sunlight.
          isDone && !isBlocked && 'bg-transparent',
          marker === 'queued' && 'outline-2 outline-offset-[-2px] outline-dashed outline-hairline-strong',
          isCurrent && 'border-2 border-accent bg-surface',
          isSkipped && !isBlocked && 'border border-skipped bg-skipped-soft',
          // BLOCKED IS LOUD: an amber left border and FULL opacity. No strikethrough and no
          // dimming — a stop that needs a decision must not be styled like one that is finished.
          isBlocked && 'border-l-4 border-skipped bg-skipped-soft opacity-100',
          // A HELD ROW IS THE ONLY RED ON THIS LIST, and it keeps full opacity for the same reason
          // a blocked row does: it needs an action (skip it), so it must not be styled like
          // something already dealt with. `border-l-4` matches the blocked treatment's shape so
          // "this row wants something from you" is one visual grammar in two colours.
          isHeld && 'border-l-4 border-danger bg-danger-soft opacity-100',
          variant === 'pane' && 'min-h-[60px]',
          // The running stop already wears the hi-vis border; this marks one the crew opened instead.
          isOnScreen && !isCurrent && 'outline-2 outline-offset-[-2px] outline-ink outline-solid',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-9 shrink-0 items-center justify-center lettering tabular rounded-sm text-lg font-bold',
            isBlocked
              ? 'bg-skipped text-ink-inverse'
              : // Ahead of `isCurrent`: a held stop the crew is standing at must not wear the
                // hi-vis GO marker. Hi-vis on this screen means "this is the work"; that is the
                // opposite of what a hold says, and the marker is what gets scanned first.
                isHeld
                ? 'bg-danger text-ink-inverse'
                : isCurrent
                  ? 'bg-accent text-accent-ink'
                  : isDone
                    ? 'border-2 border-hairline-strong text-complete-ink'
                    : isSkipped
                      ? 'bg-skipped text-ink-inverse'
                      : 'bg-sunken text-ink',
          )}
        >
          {isBlocked ? (
            <AlertTriangle className="size-5" />
          ) : isHeld ? (
            <Ban className="size-5" />
          ) : isDone ? (
            <Check className="size-5" />
          ) : (
            stop.sequence
          )}
        </span>
        <span className="min-w-0 flex-1">
          {/* The status is stated in text for screen readers, since the pill and the border
              carry it visually. */}
          <span className="sr-only">
            Stop {stop.sequence}, {status.replace('_', ' ')}
            {/* The sync state is announced in words, never by the dashed outline alone. */}
            {marker === 'queued' ? ', not yet synced' : ''}
            {isBlocked ? ', didn’t save' : ''}
            {/* Announced in words, so the red border and the Ban glyph are never the only carrier
                — and stated in the row's LABEL rather than only in the subtext, because the subtext
                loses to `isBlocked` when both apply. */}
            {isHeld ? ', account on hold, do not work' : ''}
            {/* SPOKEN, never carried by the glyph alone — an icon is invisible to a screen reader and
                ambiguous in sunlight (the same rule the standing-notes panel states). */}
            {flags.length > 0
              ? `, ${flags.map((flag) => FLAG_ROW_META[flag].label).join(', ')}`
              : ''}
            :{' '}
          </span>
          <span
            className={cn(
              'lettering block truncate font-semibold',
              isDone && !isBlocked ? 'text-ink-muted' : 'text-ink',
              variant === 'list' ? 'text-xl' : 'text-lg',
            )}
          >
            {stop.addressLine1}
          </span>
          <span className="block truncate text-sm text-ink-muted">
            {isBlocked ? (
              <span className="font-semibold text-skipped-ink">Didn’t save, open this stop</span>
            ) : isHeld && stop.hold !== null ? (
              // REPLACES the service label and the drive time, rather than sitting beside them. A
              // row has one line of subtext; "14 min drive" to an address the crew must not work is
              // noise that dilutes the only sentence on the row that matters.
              <ServiceHoldRowLabel hold={stop.hold} />
            ) : stop.skipLabel && isSkipped ? (
              <span className="text-skipped-ink">{stop.skipLabel}</span>
            ) : (
              <>
                {stop.serviceLabel}
                {stop.contextLabel ? (
                  <>
                    <span aria-hidden="true">, </span>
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

        {/*
          RIGHT-ALIGNED, OUTSIDE THE TRUNCATING BLOCK, and icon-only.

          The subtext line is single-occupancy on this row — the hold REPLACES the service label rather
          than joining it — so a flag cannot go there. And it must sit outside the `min-w-0 flex-1`
          span, or a long address truncates the flags away on a phone, which would silently drop the
          warning on exactly the narrow screen most likely to be in a driver's hand.

          No count badge and no row-colour change: the row already encodes division, hold, blocked,
          queued, current, done and skipped by colour, and an eighth meaning is how a ranking that is
          this carefully ordered stops being legible at 4am.
        */}
        {flags.length > 0 ? (
          <span aria-hidden="true" className="flex shrink-0 items-center gap-1.5 text-skipped-ink">
            {flags.map((flag) => {
              const { Icon } = FLAG_ROW_META[flag]
              return <Icon key={flag} className={variant === 'list' ? 'size-5' : 'size-4'} />
            })}
          </span>
        ) : null}
      </a>
    </li>
  )
}

export function RouteList({
  stops,
  heading,
  variant = 'list',
  className,
  /**
   * THE ROUTE-LEVEL TAIL. When this is the last thing on the route and the outbox is non-empty,
   * the "you're done" copy must SAY so — a crew who parks the truck and closes the app on a full
   * outbox is how work still gets lost, and the banner is the only other place that says it.
   */
  isRouteTail = false,
  onOpen,
}: {
  stops: readonly RouteStop[]
  /** Doubles as the nav's accessible name, so it must be unique on the page. */
  heading: string
  variant?: 'pane' | 'list'
  className?: string
  isRouteTail?: boolean
  /** Runs as a stop is opened, so the sheet can close itself over it. */
  onOpen?: () => void
}) {
  const { shownId } = useRoute()
  const { isReady, progressFor } = useVisitProgress()

  // Derived from the heading rather than the variant. The route sheet renders a second
  // `variant="list"` route alongside the inline "Up next" one, and an id built from `variant`
  // collided — duplicate DOM ids make aria-labelledby resolve to whichever element came first,
  // so one of the two navs announced the wrong heading. Slugifying the heading keeps the id
  // stable across renders; useId would change it between server and client.
  const headingId = `route-${heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`

  return (
    <nav aria-labelledby={headingId} className={className}>
      <h2
        id={headingId}
        className="px-1 font-display text-lg font-bold tracking-tight text-ink"
      >
        {heading}
      </h2>
      {stops.length === 0 ? (
        <div className="mt-2 px-1">
          <p className="text-base text-ink-muted">
            Nothing else on the route today — you’re done once this stop is closed out.
          </p>
          {/* DO NOT LET THEM CLOSE THE APP ON A FULL OUTBOX. The same component the end-of-day
              empty state uses, so the warning reads identically wherever the crew meets it. */}
          {isRouteTail ? <UnsentWorkNotice /> : null}
        </div>
      ) : (
        <ol className="mt-2 space-y-2">
          {stops.map((stop) => (
            <StopRow
              key={stop.visitId}
              stop={stop}
              variant={variant}
              isOnScreen={stop.visitId === shownId}
              onOpen={onOpen}
              progress={isReady ? progressFor(stop.visitId, stop.status) : null}
            />
          ))}
        </ol>
      )}
    </nav>
  )
}
