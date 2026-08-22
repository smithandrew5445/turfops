'use client'

// REGISTERS THE SERVICE WORKER, FROM THE CREW SCREEN ONLY (TURF-027).
//
// 'use client' JUSTIFIED: `navigator.serviceWorker` exists only in a browser. There is no server
// equivalent and nothing to render — this component returns null and exists for its effect.
//
// WHY IT IS MOUNTED BY `/today` AND NOT BY THE ROOT LAYOUT. Registering globally would mean an
// office user's browser also carries the worker, and while the worker's own allowlist would still
// refuse to cache `/board`, that safety would then rest on ONE mechanism. Mounting it here means the
// crew screen is the only place a worker is ever installed from, so the office path is protected by
// the worker never existing AND by the allowlist. Two independent reasons a revenue figure cannot
// reach CacheStorage is the right number for the constraint CLAUDE.md calls the sharpest one.
//
// The `role` prop is the SERVER'S answer, threaded from `requirePermission` in the page. The
// component never guesses it and there is no default — a missing role is a type error, the same
// argument field-view-model.ts makes about the money fields and the page makes about `hold`.

import { useEffect } from 'react'
import { announceViewer, registerFieldCache } from '@/offline/field-cache'

export type FieldCacheRegistrarProps = {
  /** The authenticated viewer's role, from the server. Only 'crew' results in a cached route. */
  role: string
}

export function FieldCacheRegistrar({ role }: FieldCacheRegistrarProps) {
  useEffect(() => {
    // ONLY A CREW VIEWER INSTALLS THE WORKER. A working owner runs a route too, so `office` reaches
    // this screen legitimately — but an office session must not be the thing that puts a caching
    // layer onto a device, because that session is the one with `financials:read`. Registration is
    // idempotent, so running it on every crew mount costs nothing and covers the first-ever load.
    if (role === 'crew') void registerFieldCache(role)

    // ANNOUNCED FOR EVERY ROLE, INCLUDING THE ONES THAT DO NOT REGISTER — and this is the important
    // half. An office user signing in on the crew tablet must reach an ALREADY-REGISTERED worker so
    // it purges the previous crew's route; skipping the announcement for office would leave that
    // cache in place under the one viewer we least want reading from it. The worker compares against
    // what it last heard, so the page's only job is to keep telling it the truth.
    void announceViewer(role)
  }, [role])

  return null
}
