import { describe, expect, it } from 'vitest'

import {
  claimsSavedOnDevice,
  resolveOfflineBadgeState,
  type OfflineBadgeState,
} from './offline-badge-state'

// THE BADGE MAY NOT OVERSTATE WHAT THE DEVICE HOLDS (TURF-047).
//
// The bug being fenced off: the binder index rendered "Saved on this device" straight from
// `is_offline_pinned`, a column the OFFICE sets on the SERVER. It reads as a fact about the crew's disk
// and is a statement of intent. They disagree exactly when it matters — a pinned article nobody has
// opened while online is not cached, the worker has no reason to fetch it, and the crew finds out in a
// dead zone.
//
// So the test worth having is not "does each state render" but "which inputs are permitted to produce
// the reassuring claim". That is a property over the whole input space, and the space is small enough to
// enumerate exhaustively — which is what the last test here does.

describe('resolveOfflineBadgeState', () => {
  it('says nothing at all about an unpinned article', () => {
    expect(resolveOfflineBadgeState({ isPinned: false, checked: true, isCached: false })).toBe('none')
  })

  it('says nothing about an unpinned article even when one is sitting in the cache', () => {
    // NOT AN OVERSIGHT. `pruneUnpinned` drops cached articles that are no longer on the announced list,
    // on every announcement, because an article is usually unpinned because it is WRONG — a superseded
    // lockout procedure, a torque spec that changed. A cache hit here is a promise with a timer on it,
    // and the shop has retracted the document.
    expect(resolveOfflineBadgeState({ isPinned: false, checked: true, isCached: true })).toBe('none')
  })

  it('stays silent while the cache read is still in flight', () => {
    // Silence rather than an optimistic guess. This screen is server-rendered, so a badge present in the
    // HTML and absent on the first client paint is also a hydration mismatch — the honest default and
    // the correct one are the same default.
    expect(resolveOfflineBadgeState({ isPinned: true, checked: false, isCached: false })).toBe('checking')
    expect(resolveOfflineBadgeState({ isPinned: true, checked: false, isCached: true })).toBe('checking')
  })

  it('confirms a pinned article that is actually on the device', () => {
    expect(resolveOfflineBadgeState({ isPinned: true, checked: true, isCached: true })).toBe('cached')
  })

  it('admits a pinned article that is NOT on the device — the bug this ticket is about', () => {
    expect(resolveOfflineBadgeState({ isPinned: true, checked: true, isCached: false })).toBe('absent')
  })
})

describe('the claim is reachable from exactly one input', () => {
  it('only pinned + checked + cached may say "Saved on this device"', () => {
    // EXHAUSTIVE over all eight combinations, because the guarantee is a negative one and a negative
    // guarantee tested by example is only ever tested where someone thought to look. Eight rows is the
    // entire input space, so this cannot be incomplete.
    const claiming: OfflineBadgeState[] = []
    const inputs: { isPinned: boolean; checked: boolean; isCached: boolean }[] = []

    for (const isPinned of [false, true]) {
      for (const checked of [false, true]) {
        for (const isCached of [false, true]) {
          const state = resolveOfflineBadgeState({ isPinned, checked, isCached })
          if (claimsSavedOnDevice(state)) {
            claiming.push(state)
            inputs.push({ isPinned, checked, isCached })
          }
        }
      }
    }

    expect(inputs).toEqual([{ isPinned: true, checked: true, isCached: true }])
    expect(claiming).toEqual(['cached'])
  })

  it('a failed or unavailable cache read never claims anything', () => {
    // `readCachedInfoSlugs` returns an empty set on ANY failure — no CacheStorage, a throwing open, a
    // private-mode browser. That arrives here as checked + not cached, so the badge downgrades to
    // "Not saved yet" rather than either claiming the article or vanishing. Understating is recoverable:
    // a crew opens it once and it becomes true.
    expect(resolveOfflineBadgeState({ isPinned: true, checked: true, isCached: false })).toBe('absent')
    expect(claimsSavedOnDevice('absent')).toBe(false)
    expect(claimsSavedOnDevice('checking')).toBe(false)
    expect(claimsSavedOnDevice('none')).toBe(false)
  })
})
