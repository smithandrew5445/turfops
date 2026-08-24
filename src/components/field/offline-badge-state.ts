// THE BADGE'S DECISION, SEPARATE FROM ITS RENDERING (TURF-047).
//
// WHY A PURE MODULE BESIDE THE COMPONENT. The same shape as `crew-size.ts` and `visit-progress.ts`, and
// for the same reason: this project's unit tests run in a `node` environment with no testing-library, so
// a rule that lives inside a `useEffect` is reachable only from Playwright. The rule here is one a
// comment cannot be trusted to hold — the whole ticket exists because a badge asserted something the
// device did not support — so it belongs somewhere a test can put pressure on it directly.
//
// THE ASYMMETRY IS THE POINT. Three inputs collapse to three states, but they do not collapse
// symmetrically: only ONE combination may produce the reassuring answer. Everything else is silence or a
// caveat. Written as an explicit function so that asymmetry is visible and testable rather than emergent
// from the order of some JSX conditionals.

/** What the binder index may say about an article's presence on this device. */
export type OfflineBadgeState =
  /** Not pinned by the office. No claim to make, so no badge. */
  | 'none'
  /** Pinned, but the cache has not been read yet. Renders nothing — silence, not a guess. */
  | 'checking'
  /** Pinned AND a cached document exists. The only state that may say "Saved on this device". */
  | 'cached'
  /** Pinned but not on the device. Says so, and names the remedy while there is still signal. */
  | 'absent'

export type OfflineBadgeInput = {
  /** Whether the office pinned this article (`is_offline_pinned`). Intent, not fact. */
  readonly isPinned: boolean
  /** Whether the CacheStorage read has completed. */
  readonly checked: boolean
  /** Whether the worker's route cache holds a document for this slug. */
  readonly isCached: boolean
}

/**
 * Resolves what the badge may claim.
 *
 * PINNING IS NECESSARY BUT NOT SUFFICIENT, and both halves matter:
 *
 * - Not sufficient, which is the bug this ticket fixes. `is_offline_pinned` is the office's intent, set
 *   on the server. A pinned article the crew has never opened online is not in the cache and the worker
 *   has no reason to fetch it, so claiming it is saved sends someone behind a building expecting a
 *   document that is not there.
 * - Still necessary, which is less obvious. An UNPINNED article that happens to sit in the cache is
 *   about to be dropped — `pruneUnpinned` reconciles the cache against the announced list on every
 *   announcement, deliberately, because an article is often unpinned precisely because it is WRONG. So a
 *   cache hit on an unpinned slug is a promise with a timer on it, and the honest answer is no badge.
 */
export function resolveOfflineBadgeState({
  isPinned,
  checked,
  isCached,
}: OfflineBadgeInput): OfflineBadgeState {
  if (!isPinned) return 'none'
  if (!checked) return 'checking'
  return isCached ? 'cached' : 'absent'
}

/** Whether a state is allowed to tell the crew the article is on the device. */
export function claimsSavedOnDevice(state: OfflineBadgeState): boolean {
  return state === 'cached'
}
