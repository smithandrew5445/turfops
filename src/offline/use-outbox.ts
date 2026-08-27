'use client'

// THE REACT SEAM ONTO THE OUTBOX (TURF-013).
//
// ONE OUTBOX PER DEVICE, not per component. Two instances over the same IndexedDB store would both
// flush the same entry, and while the idempotency key makes that safe on the server it doubles the
// requests a tablet on a weak signal has to make. So the instance is module-level and every hook
// subscribes to it.

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { attachOutboxTriggers, browserOutboxDeps, createOutbox, type Outbox } from './outbox'
import type { OutboxEntry } from './outbox-entry'
import { sendOutboxRequest } from './outbox-sender'

let instance: Outbox | null = null

export function getOutbox(): Outbox {
  instance ??= createOutbox(browserOutboxDeps(sendOutboxRequest))
  return instance
}

/** Test seam. Nothing in the app calls this; it exists so a test can install a fake-dep outbox
 *  without a browser. */
export function setOutboxForTesting(outbox: Outbox | null): void {
  instance = outbox
}

export type UseOutbox = {
  /** `pending` + `inflight`. What OfflineBanner shows. Blocked entries are excluded: they are not
   *  syncing, so counting them as "queued" would promise a retry that will never come. */
  queuedCount: number
  blockedCount: number
  entryForVisit(visitId: string): OutboxEntry | null
  /** The queued reading for one machine-day, if any (TURF-060). Keyed by `(equipmentId, logDate)`
   *  because an odometer row has no visit — see `OutboxTarget`. */
  entryForTrip(equipmentId: string, logDate: string): OutboxEntry | null
  flushNow(): void
}

/**
 * THE SSR SNAPSHOT, ONE FROZEN INSTANCE (TURF-054).
 *
 * `useSyncExternalStore` compares snapshots by IDENTITY, so a `getServerSnapshot` that returns a new
 * object literal each call can never be equal to its predecessor — which is what React's "should be
 * cached to avoid an infinite loop" warning is about. Hoisted to module scope and frozen so the
 * mistake cannot be reintroduced by editing the value in place.
 */
const SERVER_SNAPSHOT = Object.freeze({
  queuedCount: 0,
  blockedCount: 0,
  isFlushing: false,
  entries: Object.freeze([]) as never[],
})

function getServerSnapshot(): typeof SERVER_SNAPSHOT {
  return SERVER_SNAPSHOT
}

export function useOutbox(): UseOutbox {
  const outbox = getOutbox()

  // `useSyncExternalStore` rather than useState + useEffect: it is the only hook that cannot tear
  // during a concurrent render, and the depth on this banner is the one number in the app that
  // must never be stale or optimistic.
  const snapshot = useSyncExternalStore(
    useCallback((onChange: () => void) => outbox.subscribe(onChange), [outbox]),
    () => outbox.snapshot(),
    // Server snapshot. Zero is the honest answer during SSR — the server cannot know what is in a
    // device's IndexedDB, and guessing would be a hydration mismatch on the component whose entire
    // job is to be trusted.
    //
    // RETURNS A MODULE CONSTANT, NOT A FRESH LITERAL (TURF-054). This used to build a new object on
    // every call, so React logged "The result of getServerSnapshot should be cached to avoid an
    // infinite loop" on every field page load: it compares snapshots by identity, and a new object
    // is never equal to the last one. The value is immutable and identical for every render, so one
    // frozen instance is the correct shape.
    //
    // Found once the e2e suite started failing on console.error (TURF-046). It had been warning in
    // the log for as long as this hook has existed, on the offline banner — the one component the
    // handoff says must never show a stale depth.
    getServerSnapshot,
  )

  useEffect(() => {
    // Reads the persisted queue and re-sends anything left `inflight` by a force-close.
    void outbox.start()
    return attachOutboxTriggers(outbox)
  }, [outbox])

  const flushNow = useCallback(() => void outbox.flush(), [outbox])
  const entryForVisit = useCallback((visitId: string) => outbox.entryForVisit(visitId), [outbox])
  const entryForTrip = useCallback(
    (equipmentId: string, logDate: string) => outbox.entryForTrip(equipmentId, logDate),
    [outbox],
  )

  return useMemo(
    () => ({
      queuedCount: snapshot.queuedCount,
      blockedCount: snapshot.blockedCount,
      entryForVisit,
      entryForTrip,
      flushNow,
    }),
    [snapshot.queuedCount, snapshot.blockedCount, entryForVisit, entryForTrip, flushNow],
  )
}
