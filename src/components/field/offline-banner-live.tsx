'use client'

// The client island that feeds OfflineBanner its REAL depth (TURF-013).
//
// A separate file rather than a hook call inside offline-banner.tsx: that component is a pure
// presenter taking `queuedCount`, and it stays that way so it can be rendered at any depth in a
// test or a wireframe without an IndexedDB. This wrapper is the only thing that knows an outbox
// exists.
//
// `/today` is a Server Component, so it cannot read the device queue at all. This is the smallest
// possible change to that page: one import swap, no restructuring.

import { OfflineBanner } from './offline-banner'
import { useOutbox } from '@/offline/use-outbox'

export function OfflineBannerLive() {
  const { queuedCount } = useOutbox()
  return <OfflineBanner queuedCount={queuedCount} />
}
