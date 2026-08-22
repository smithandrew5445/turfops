'use client'

// EMPTIES THE ROUTE CACHE WHEN THE SESSION IS GONE (TURF-027).
//
// 'use client' JUSTIFIED: CacheStorage is a browser API. Nothing to render — null, one effect.
//
// WHY IT HANGS OFF THE SIGNED-OUT RENDER RATHER OFF A SIGN-OUT BUTTON. This branch of `/today` is
// what a device shows for BOTH ways a session ends — the crew tapped sign out, or it expired
// overnight. Attaching the purge to the render means neither path can forget it, and a future
// sign-out button added elsewhere inherits it for free. A button-only purge would miss expiry
// entirely, which is the more common case on a tablet that sits in a truck.
//
// It runs with the radio off, because deleting a local cache needs no network — see the long note in
// src/offline/field-cache.ts on why purging locally FIRST is the right order.

import { useEffect } from 'react'
import { purgeFieldCache } from '@/offline/field-cache'

export function SignedOutCachePurge() {
  useEffect(() => {
    void purgeFieldCache()
  }, [])

  return null
}
