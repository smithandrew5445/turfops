'use client'

// THE END-OF-DAY TAIL (TURF-013).
//
// The crew screen's empty state is not only the 7am "nothing dispatched yet" case — it is also what
// a crew sees AFTER THE LAST STOP, and that is the dangerous one. A crew who reads "you're done",
// parks the truck and closes the app on a non-empty outbox is how work still gets lost, after every
// other part of this ticket has done its job: the write is durable, it just never got sent, and
// nobody was told.
//
// The banner cannot cover this. It answers "how much is unsent" in a strip at the top of the
// screen; this answers "do not walk away yet" at the point in the flow where walking away is the
// obvious next move.
//
// Renders NOTHING when the queue is empty and once it has been read. A reassuring "all synced"
// slab would be the permanent-green-bar noise offline-banner.tsx already rejects.

import { CloudOff } from 'lucide-react'
import { useVisitProgress } from './use-visit-progress'
import { shouldWarnAboutUnsentWork, unsentWorkCount } from './visit-progress'

export function UnsentWorkNotice() {
  const { isReady, queuedCount, blockedCount } = useVisitProgress()

  // The decision lives in visit-progress.ts so it is unit-testable: reaching this state in an e2e
  // test means completing a whole route, which would mutate the demo database.
  if (!shouldWarnAboutUnsentWork({ isReady, queuedCount, blockedCount })) return null
  const unsent = unsentWorkCount(queuedCount, blockedCount)

  return (
    // Polite, not assertive: they are finishing their day, not mid-emergency, and the banner is
    // already carrying the count. Amber and a left border, matching the blocked treatment in the
    // route list, so "needs your attention" looks the same everywhere on this screen.
    <p
      role="status"
      aria-live="polite"
      className="mt-4 border-l-4 border-skipped bg-skipped-soft px-4 py-3 text-left text-base font-semibold text-skipped-ink"
    >
      <CloudOff aria-hidden="true" className="mr-2 inline size-5 align-text-bottom" />
      <span className="tabular">{unsent}</span>
      {` update${unsent === 1 ? '' : 's'} from today ${unsent === 1 ? 'has' : 'have'} not reached the office yet.`}
      <span className="mt-1 block text-sm font-normal text-ink-muted">
        Everything is saved on this device. Leave the app open until this clears — it sends on its
        own as soon as you have signal.
      </span>
    </p>
  )
}
