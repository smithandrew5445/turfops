// THE ONE PLACE A PINNED PATH BECOMES A PINNED SLUG (TURF-047).
//
// `getPinnedInfoPaths` returns `/today/info/<slug>` because that is the shape a URL-keyed cache
// thinks in. The worker wants the SLUG, because `public/sw.js` rebuilds the path from its own
// `INFO_PATH_PREFIX` constant — a page is not permitted to name a cacheable path, which is the same
// argument the query's own comment makes about not trusting a page-supplied path.
//
// EXTRACTED BECAUSE THERE ARE NOW TWO CALLERS. `/today` announced this list first; `/today/info`
// announces it too (TURF-047), so the crew has been told twice by the time they are looking at the
// list of articles. Two inline copies of a parse whose failure mode is "nothing is cached and nobody
// finds out until a dead zone" is exactly the kind of duplication that drifts in one place only.
//
// TOLERANT BY DESIGN, and the direction matters: a path this cannot parse is DROPPED rather than
// passed through as a malformed slug. The worker would refuse it anyway (its allowlist is built from
// these same slugs), so the choice is between an article that quietly is not cached and a cache key
// that cannot ever match a request. The first is a missing article; the second is a lie in the
// allowlist.

/**
 * Converts `/today/info/<slug>` paths into bare slugs for the service worker.
 *
 * Drops anything that does not yield a non-empty final segment, and drops a segment containing a
 * slash — the worker applies the same rule when it decides whether to cache, so a value that cannot
 * survive that check has no reason to cross the boundary.
 */
export function slugsFromPinnedPaths(paths: readonly string[]): string[] {
  const slugs: string[] = []
  for (const path of paths) {
    const slug = path.split('/').at(-1)
    if (slug === undefined || slug === '') continue
    slugs.push(slug)
  }
  return slugs
}
