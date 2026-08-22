'use client'

// THE STALENESS LABEL (TURF-027, acceptance criterion 3).
//
// "A cached route that is stale says so plainly, with the time it was fetched. A crew acting on
// yesterday's route because it rendered confidently is worse than an honest 'last updated 6:40am'."
//
// 'use client' JUSTIFIED, and it is the whole reason this is a separate component from the page:
// the age of the document can only be computed against the DEVICE'S clock at the moment the crew is
// looking at it. A server render cannot know it — by definition the server thinks it is now — and
// the interesting case is a document the server rendered hours ago and never re-rendered because it
// came back out of CacheStorage instead. The `renderedAtIso` prop is baked into that cached HTML;
// this component is what reads it late.
//
// It also re-evaluates on a timer, because a crew who leaves this screen open in a dead zone must
// watch it AGE. A notice that was accurate when the page painted and then silently stops being
// accurate is the same silence the module exists to remove.
//
// NO MONEY, NO ROUTE DATA. This component receives one ISO timestamp and nothing else.

import { useCallback, useSyncExternalStore } from 'react'
import { Clock, TriangleAlert } from 'lucide-react'
import { formatFetchedAt, routeFreshness } from './route-freshness'
import { cn } from '@/lib/utils'

/** Re-checked every 30s. Fast enough that the escalation to `risky` lands while the crew is still
 *  looking at the screen; slow enough to be irrelevant to a tablet's battery. */
const TICK_MS = 30_000

export type CachedRouteNoticeProps = {
  /** The instant the SERVER rendered the document this notice is part of. */
  renderedAtIso: string
}

export function CachedRouteNotice({ renderedAtIso }: CachedRouteNoticeProps) {
  // THE DEVICE CLOCK AS AN EXTERNAL STORE, which is exactly what it is — the same choice
  // use-outbox.ts makes about the queue depth, and for the same two reasons. It cannot tear during a
  // concurrent render, and it gives an explicit SERVER snapshot.
  //
  // The server snapshot is `null`, deliberately. The server renders this component too, and a server
  // that computed the age would always conclude 'live' — then the client would correct it to 'risky'
  // on a cached document, and that disagreement is a hydration mismatch on a safety notice. So the
  // first paint is silent by construction rather than by a guard someone could remove.
  const nowMs = useSyncExternalStore(
    useCallback((onChange: () => void) => {
      // A crew who leaves this screen open in a dead zone must watch it AGE. A notice that was
      // accurate when the page painted and then silently stops being accurate is the same silence
      // this component exists to remove.
      const timer = setInterval(onChange, TICK_MS)
      return () => clearInterval(timer)
    }, []),
    // Quantised to the tick. `Date.now()` raw would return a new value on every read, and
    // useSyncExternalStore treats a changed snapshot as a reason to re-render — an unquantised clock
    // is an infinite render loop.
    () => Math.floor(Date.now() / TICK_MS) * TICK_MS,
    () => null,
  )

  if (nowMs === null) return null

  const freshness = routeFreshness({ renderedAtIso, nowMs })
  if (freshness.kind === 'live') return null

  const fetchedAt = formatFetchedAt(renderedAtIso)
  const isRisky = freshness.kind === 'risky'
  const Icon = isRisky ? TriangleAlert : Clock

  return (
    <div
      // `status`/polite even in the risky case. `alert` would interrupt a screen-reader user
      // mid-sentence every time the timer escalated, and this is a standing condition rather than
      // an event — the same reasoning offline-banner.tsx applies to connectivity.
      role="status"
      aria-live="polite"
      data-testid="cached-route-notice"
      className={cn(
        'flex items-start gap-2 border-b-2 px-4 py-2.5 text-left',
        isRisky
          ? 'border-skipped bg-skipped-soft text-skipped-ink'
          : 'border-hairline bg-sunken text-ink-muted',
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <p className="text-base font-semibold">
        {/* THE TIME IS THE MESSAGE, so it is first and it is tabular. Not "cached" and not
            "offline" — a crew does not need to know which layer produced this, only how old what
            they are reading is. */}
        Saved copy from <span className="tabular">{fetchedAt ?? 'an unknown time'}</span>
        <span className="mt-0.5 block text-sm font-normal">
          {isRisky
            ? 'This is old enough that the office may have changed it. Confirm before you work a stop — a cancelled visit or an account on hold would not show here.'
            : 'Not updated since then. Anything you log is still saved on this device.'}
        </span>
      </p>
    </div>
  )
}
