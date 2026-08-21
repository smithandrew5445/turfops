'use client'

// 'use client' JUSTIFIED: connectivity is a browser fact. `navigator.onLine` and the
// online/offline events exist only on the client, and the queue depth lives in the device's
// outbox. A Server Component cannot know either — the server is by definition reachable when
// it renders.
//
// field-scout's requirement is HONESTY, not optimism: a crew that believes a completion saved
// when it did not will not re-enter it, and the visit is lost. So the banner states the queue
// depth explicitly and never disappears while anything is unsent.

import { useEffect, useState } from 'react'
import { CloudOff, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'

export type OfflineBannerProps = {
  /**
   * How many field updates are waiting to sync. Passed in rather than read here so the outbox
   * has one owner (TURF-007's queue) and this component stays a pure presenter.
   */
  queuedCount: number
}

export function OfflineBanner({ queuedCount }: OfflineBannerProps) {
  // Starts optimistic and corrects on mount. Initialising from navigator.onLine directly would
  // make the server HTML and the first client render disagree — a hydration mismatch on the
  // one component whose job is to be trusted.
  const [isOnline, setIsOnline] = useState(true)

  useEffect(() => {
    const sync = () => setIsOnline(navigator.onLine)
    sync()
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [])

  // Online with an empty queue is the normal case and gets no banner: a permanent green
  // "connected" bar is noise that trains the crew to ignore the strip entirely.
  if (isOnline && queuedCount === 0) return null

  const Icon = isOnline ? RefreshCw : CloudOff

  return (
    <div
      // `status` + polite: a screen-reader user is told when connectivity changes, but it does
      // not interrupt them mid-sentence the way an alert would.
      role="status"
      aria-live="polite"
      className={cn(
        'flex items-center justify-center gap-2 px-4 py-2.5 text-center font-display text-base font-bold',
        isOnline ? 'bg-accent text-accent-ink' : 'bg-skipped text-ink-inverse',
      )}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      <span>
        {isOnline ? 'Back in range — syncing' : 'Offline'}
        {queuedCount > 0 ? (
          <>
            {' — '}
            <span className="tabular">{queuedCount}</span>
            {` update${queuedCount === 1 ? '' : 's'} queued`}
            {isOnline ? '' : ', will sync when back in range'}
          </>
        ) : null}
      </span>
    </div>
  )
}
