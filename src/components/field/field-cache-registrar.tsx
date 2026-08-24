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
import {
  announcePinnedArticles,
  announceViewer,
  registerFieldCache,
} from '@/offline/field-cache'

export type FieldCacheRegistrarProps = {
  /** The authenticated viewer's role, from the server. Only 'crew' results in a cached route. */
  role: string
  /**
   * Slugs of binder articles the owner pinned for offline reading (Slice 3).
   *
   * From `getPinnedInfoPaths`, which already filters to published, crew-visible, pinned rows — but the
   * worker re-checks anyway, because a page may not name a cacheable path.
   *
   * REQUIRED rather than defaulted to `[]`. A default would let a future field route mount this and
   * silently un-pin everything the crew relies on, which is invisible until someone is in a dead zone
   * — the same argument this file already makes about `role` having no default.
   */
  pinnedSlugs: readonly string[]
}

export function FieldCacheRegistrar({ role, pinnedSlugs }: FieldCacheRegistrarProps) {
  // Serialised so the effect re-runs when the LIST changes rather than when its array identity does.
  // A new array on every server render would otherwise re-post the same slugs on every navigation —
  // harmless but pointless, and it would make the effect's dependency a lie.
  const pinnedKey = pinnedSlugs.join(',')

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
    //
    // THE PINNED LIST FOLLOWS, and that ordering is load-bearing: the worker refuses a pinned list from a
    // non-crew viewer, and a viewer CHANGE purges the meta cache — so a list written first would be
    // discarded by the announcement that follows it. Sequenced through the promise rather than fired
    // in parallel for exactly that reason.
    //
    // Announced for every role, like the viewer: an office user on the shared tablet sends an empty
    // list, and the worker's own role check means it is ignored rather than trusted. The purge on
    // viewer change is what actually clears the previous crew's articles.
    void announceViewer(role).then(() =>
      announcePinnedArticles(role === 'crew' ? pinnedKey.split(',').filter((slug) => slug !== '') : []),
    )
  }, [role, pinnedKey])

  return null
}
