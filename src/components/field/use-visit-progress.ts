'use client'

// THE REACT SEAM FOR PER-STOP STATE (TURF-013).
//
// `useOutbox` answers "how much is unsent" for the banner. This answers the different question the
// route list and the action bar ask: "what does THIS stop look like right now".
//
// THE `isReady` FLAG IS THE POINT OF THIS FILE, and it is the requirement that is easiest to miss.
// On a reload the page's server HTML carries the SERVER's status for every stop, and the outbox is
// read from IndexedDB asynchronously a moment later. Painting the server status first means a crew
// who completed stop 3 offline, then reloaded, sees stop 3 revert to "not done" for one frame. A
// crew must never see their completion revert — that is the exact loss of confidence TURF-013 is
// about. One frame of a wrong "not done" is worse than 200ms of a neutral skeleton, so status is
// withheld until the store has been read once.
//
// There is no new subscription mechanism here: `useOutbox` already calls `outbox.start()` on mount,
// and `start()` publishes the persisted depth BEFORE flushing (src/offline/outbox.ts). So the first
// publish IS the "store has been read" signal, and it always arrives — including when the queue is
// empty, because `refresh()` publishes unconditionally.
//
// `isReady` is tracked in a module-level flag read through `useSyncExternalStore`, not `useState`
// set from an effect. Three reasons, in order of importance: the outbox is an external system and
// this is the hook for those; `getServerSnapshot` returns false so SSR renders the skeleton rather
// than a status it cannot know; and the flag is per-DEVICE, not per-component, so the route list and
// the action bar cannot disagree about whether the queue has been read — which would show a stop as
// done in one place and not-yet-known in another on the same frame.

import { useSyncExternalStore } from 'react'
import { getOutbox, useOutbox } from '@/offline/use-outbox'
import type { VisitStatus } from '@/components/office/property-view-model'
import { deriveVisitProgress, type VisitProgress } from './visit-progress'

/** Flipped by the first publish from the outbox, and never back: once the persisted queue has been
 *  read, it has been read. A navigation between field routes must not re-show the skeleton. */
let hasReadStore = false
const readyListeners = new Set<() => void>()

function subscribeReady(listener: () => void): () => void {
  readyListeners.add(listener)

  // Already carrying entries means a publish has happened, so waiting for another would hold the
  // skeleton up for no reason. This is the remount case.
  const outbox = getOutbox()
  if (!hasReadStore && outbox.snapshot().entries.length > 0) hasReadStore = true

  const unsubscribe = outbox.subscribe(() => {
    if (hasReadStore) return
    hasReadStore = true
    for (const notify of readyListeners) notify()
  })

  return () => {
    readyListeners.delete(listener)
    unsubscribe()
  }
}

/** Test seam, so a test can assert the pre-read skeleton after an earlier test flipped the flag. */
export function resetOutboxReadyForTesting(): void {
  hasReadStore = false
  readyListeners.clear()
}

export type UseVisitProgress = {
  /** False until the device queue has been read once. Render a skeleton, not a status. */
  isReady: boolean
  progressFor(visitId: string, serverStatus: VisitStatus): VisitProgress
  queuedCount: number
  blockedCount: number
  flushNow(): void
}

export function useVisitProgress(): UseVisitProgress {
  const { entryForVisit, queuedCount, blockedCount, flushNow } = useOutbox()

  const isReady = useSyncExternalStore(
    subscribeReady,
    () => hasReadStore,
    // False on the server: it has no device queue to have read. This is what makes the SSR HTML
    // carry the neutral skeleton rather than a status that could contradict the device.
    () => false,
  )

  // NOT memoised, deliberately, and the counts are NOT used as a cache key.
  //
  // Memoising this on `[queuedCount, blockedCount]` was the first version and it is subtly wrong:
  // an entry moving pending -> blocked leaves `queuedCount + blockedCount` unchanged in the cases
  // that matter, so the callback identity would not change and a stop would keep rendering "Saved
  // on this device" after its write had been permanently rejected. That is precisely the revocation
  // this ticket exists to make visible.
  //
  // A plain function is correct instead of clever. `useOutbox` re-renders this component on every
  // outbox publish via `useSyncExternalStore`, so the read below always happens against the current
  // snapshot, and `deriveVisitProgress` is a pure map over one small object.
  function progressFor(visitId: string, serverStatus: VisitStatus): VisitProgress {
    return deriveVisitProgress(serverStatus, entryForVisit(visitId))
  }

  return { isReady, progressFor, queuedCount, blockedCount, flushNow }
}

/** The neutral placeholder a stop shows before the queue has been read. Deliberately not a
 *  spinner and deliberately not a status: it says "we do not know yet", which is true. */
export const STOP_STATUS_PENDING_LABEL = 'Checking this device…'

export type { VisitProgress }
