'use client'

// THE BADGE THAT TELLS THE TRUTH ABOUT WHAT IS ON THE DEVICE (TURF-047).
//
// WHAT WAS WRONG. This badge used to render from `is_offline_pinned` — a column the OFFICE sets, on
// the server, meaning "the owner intends this to be available offline". It was presented to the crew as
// "Saved on this device", which is a claim about the disk in their hands. Those are different facts, and
// they disagree exactly when it matters: a pinned article the crew has never opened online is not cached,
// and the worker has no reason to go and fetch it. The crew reads "Saved on this device", walks behind a
// building, and taps into a failed navigation.
//
// A badge that overstates offline availability is worse than no badge. Without it a crew checks before
// they leave signal; with it they trust it and find out in the one place they cannot fix it.
//
// 'use client' JUSTIFIED: CacheStorage is a browser API. This is the only interactive thing on an
// otherwise pure server-rendered screen, and it is a deliberately small island — it renders one span per
// article and reads one cache once. The binder index stays a Server Component; this mounts inside it.
//
// WHY IT READS THE CACHE RATHER THAN ASKING THE WORKER. The worker may be idle, and a `postMessage`
// whose reply never arrives would put the badge back to guessing. CacheStorage is readable from the page
// with no worker involved, so the answer is available even when the worker is asleep or dead.

import { CloudOff, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'

import { readCachedInfoSlugs } from '@/offline/field-cache'
import { resolveOfflineBadgeState } from './offline-badge-state'

export type OfflineArticleBadgeProps = {
  /** The article's slug — the identifier the worker caches under. */
  slug: string
  /**
   * Whether the OFFICE pinned this article. Not sufficient on its own, which is the whole point of
   * this component, but still necessary: an unpinned article that happens to be in the cache is about
   * to be pruned on the next announcement, so promising it would be a promise with a timer on it.
   */
  isPinned: boolean
  /**
   * Whether this article carries images (TURF-049).
   *
   * NARROWS THE CLAIM RATHER THAN CHANGING IT, and the distinction matters. Increment 3 ships images
   * as network-only on the crew reader: the worker caches the article DOCUMENT, and an image is a
   * separate request it has not been told about. So for an article WITH images, "Saved on this device"
   * over-promises — the text is there and the pictures are not.
   *
   * But an article with NO images is genuinely, completely saved, and saying "Text saved" about it
   * would understate the truth for no reason. Two thirds of the seeded binder has no images at all.
   * So the wording follows the fact rather than the feature flag — which is the same rule this whole
   * component exists to enforce, applied one level down.
   */
  hasImages: boolean
}

export function OfflineArticleBadge({ slug, isPinned, hasImages }: OfflineArticleBadgeProps) {
  // TWO FACTS, NOT A STATE MACHINE. `checked` is whether the CacheStorage read has come back and
  // `isCached` is what it said; the badge's state is DERIVED from them by `resolveOfflineBadgeState`.
  // Kept that way so the rule about which inputs may claim "saved" lives in a pure module with an
  // exhaustive test over all eight combinations, rather than in the order of the JSX below — this is a
  // negative guarantee, and a negative guarantee enforced by branch ordering is one refactor from gone.
  const [checked, setChecked] = useState(false)
  const [isCached, setIsCached] = useState(false)

  useEffect(() => {
    if (!isPinned) return
    let active = true
    void readCachedInfoSlugs().then((slugs) => {
      if (!active) return
      setIsCached(slugs.has(slug))
      setChecked(true)
    })
    // Cancelled on unmount so a resolved read cannot set state on a gone component — the crew taps
    // through this list fast, and the read is one microtask behind them.
    return () => {
      active = false
    }
  }, [slug, isPinned])

  const state = resolveOfflineBadgeState({ isPinned, checked, isCached })

  // 'none' is an unpinned article and 'checking' is a read still in flight. Both render nothing: no
  // claim to make, and silence is also what keeps the server HTML and the first client paint identical.
  if (state === 'none' || state === 'checking') return null

  if (state === 'cached') {
    return (
      <span className="mt-1.5 inline-flex items-center gap-1.5 self-start rounded-sm border border-accent/40 bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-ink">
        <WifiOff aria-hidden="true" className="size-3.5" />
        {/* See `hasImages`: the wording follows what is actually on the device. An article with images
            has its text cached and its pictures not, and the alt text is what a crew reads in a dead
            zone — so claiming the whole article is saved would be the same over-promise this component
            was built to remove. */}
        {hasImages ? 'Text saved on this device' : 'Saved on this device'}
      </span>
    )
  }

  // NOT CACHED, AND SAID PLAINLY. The wording names the remedy rather than the failure, because this is
  // actionable and the action is trivial while there is still signal: open it once. "Not saved yet" also
  // carries that it is expected to become saved, which is true — the worker caches it on first visit.
  return (
    <span className="mt-1.5 inline-flex items-center gap-1.5 self-start rounded-sm border border-hairline-strong px-2 py-0.5 text-xs font-semibold text-ink-muted">
      <CloudOff aria-hidden="true" className="size-3.5" />
      Not saved yet — open once to keep it
    </span>
  )
}
