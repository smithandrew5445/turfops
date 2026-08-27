import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

// EVERY TOP-LEVEL OFFICE ROUTE MUST BE REACHABLE, either from the NAV or via an href from elsewhere.
//
// THE BUG CLASS THIS CLOSES — it has bitten three times:
//
// 1. Slice 3's shop binder was unreachable until a link was added to /today (TURF-055).
// 2. TURF-041 found nine dead nav links: items pointing at routes that don't exist.
// 3. Found 2026-08-27: `/equipment` was the INVERSE — a live route (all of Slice 2 + TURF-033's
//    assignment history) with ZERO inbound links from anywhere in the app. Reachable only by
//    hand-typing a URL, while the landing page advertised "equipment tracking" as shipped. Fixed by
//    adding it to NAV in src/app/(office)/layout.tsx.
//
// WHY NO EXISTING TEST CAUGHT IT. Every e2e spec enters a slice with `page.goto('/equipment')` and
// only then clicks. That proves intra-slice links and is structurally blind to the entry point —
// same mechanism that left the shop binder unreachable.
//
// THE PATTERN: structural source-scanning, like `src/app/e2e-fixture-wiring.test.ts`,
// `src/db/unit-suite-has-no-database.test.ts`, and `src/app/(public)/page-stats.test.ts`. No DOM, no
// database, no browser. Reads the file tree and the source text, asserts an invariant.
//
// WHAT THIS PREVENTS. A new top-level office route (e.g., `/schedule`, `/invoices`) can now ship
// only if it is in NAV or linked from somewhere — or if it is explicitly exempted with a written
// reason. Removing an entry-point link without adding it to NAV fails this test and names the route.

const OFFICE_DIR = join(process.cwd(), 'src/app/(office)')
const LAYOUT_PATH = join(OFFICE_DIR, 'layout.tsx')

/**
 * Routes exempt from the reachability rule, each with the reason why.
 *
 * A detail route linked from its parent list is fine (e.g., `/equipment/[id]/edit` linked from the
 * fleet table), and those are automatically handled below — this constant is for top-level segments
 * that are DELIBERATELY unreachable from the UI and accessed some other way.
 *
 * Currently empty. A future route that fits: an owner-facing `/api-docs` reached only via a link in
 * the email they get when they create an API key, which would be exempt because the inbound link is
 * email not source code.
 */
const EXEMPT: Record<string, string> = {}

/**
 * Top-level route segments under src/app/(office)/ that have a page.tsx, excluding detail routes.
 *
 * A "top-level" segment is one directly under (office) — `/equipment`, `/properties`, `/board` — as
 * opposed to `/equipment/[id]/edit`, which is a detail route. Detail routes are EXPECTED to be
 * linked from their parent rather than appearing in NAV, so they are not checked here.
 */
function topLevelOfficeRoutes(): readonly string[] {
  const routes: string[] = []
  for (const entry of readdirSync(OFFICE_DIR, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('.')) {
      const pagePath = join(OFFICE_DIR, entry.name, 'page.tsx')
      try {
        readFileSync(pagePath, 'utf8')
        routes.push(`/${entry.name}`)
      } catch {
        // No page.tsx means this is not a routable segment — some other layout or grouping.
      }
    }
  }
  return routes.sort()
}

/** The NAV array from src/app/(office)/layout.tsx, extracted from source. */
function navItemsFromLayout(): readonly string[] {
  const source = readFileSync(LAYOUT_PATH, 'utf8')

  // Find the NAV constant: `const NAV = [ ... ] as const`
  const navMatch = /const NAV = \[([\s\S]*?)\] as const/.exec(source)
  if (!navMatch) {
    throw new Error('could not find NAV array in src/app/(office)/layout.tsx')
  }

  // Strip // comments from each line so we don't match commented-out nav items.
  // This is critical: the test broke because `// { href: '/equipment', ... }` was matching.
  const navContent = navMatch[1]!
    .split('\n')
    .map((line) => {
      const commentIndex = line.indexOf('//')
      return commentIndex >= 0 ? line.slice(0, commentIndex) : line
    })
    .join('\n')

  // Extract every `{ href: '/something', ... }` from the array
  const hrefs: string[] = []
  const hrefPattern = /\{\s*href:\s*['"`]([^'"`]+)['"`]/g
  for (const match of navContent.matchAll(hrefPattern)) {
    hrefs.push(match[1]!)
  }

  return hrefs
}

/**
 * Check if a TOP-LEVEL route (like `/equipment`, not `/equipment/[id]/edit`) is linked from any file
 * under src/, excluding the route's own directory AND any components that are obviously part of that
 * route's slice.
 *
 * For top-level routes, we match the EXACT path (e.g., `href="/equipment"` with nothing after it),
 * not just the prefix. This is critical: `/equipment/[id]/edit` being linked does NOT prove
 * `/equipment` (the list page) is reachable.
 *
 * WHY WE EXCLUDE THE ROUTE'S OWN DIRECTORY AND ITS COMPONENTS. `/equipment/new` linking to
 * `/equipment` (its parent list) does not prove `/equipment` is reachable — it only proves
 * intra-slice navigation works. Same for `equipment-list-table.tsx` — that component IS the
 * equipment slice, just in a different directory. We need an INBOUND link from OUTSIDE the slice.
 *
 * The heuristic: exclude `src/app/(office)/<route>/` AND `src/components/office/<route>-*`. This
 * caught the original bug: `/equipment` had zero links from outside those two directories.
 */
function isLinkedFromElsewhere(route: string): boolean {
  const routeName = route.slice(1) // `/equipment` → `equipment`
  const routeDir = join(process.cwd(), 'src/app/(office)', routeName)
  const componentsDir = join(process.cwd(), 'src/components/office')

  const srcDir = join(process.cwd(), 'src')
  return scanForHref(srcDir, route, routeDir, componentsDir, routeName)
}

/**
 * Recursively scan a directory for files containing `href` attributes or properties that reference
 * the EXACT given path (not just as a prefix), excluding any file under `excludeDir` or any component
 * file whose name starts with `<routeName>-` under `componentsDir`.
 *
 * EXACT match is critical for top-level routes. We want `href="/equipment"`, NOT
 * `href="/equipment/123/edit"`. The pattern matches the path followed by a quote/backtick/brace
 * delimiter to ensure it's the complete path.
 */
function scanForHref(
  dir: string,
  path: string,
  excludeDir: string,
  componentsDir: string,
  routeName: string,
): boolean {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)

    // Skip the route's own directory — we want INBOUND links only.
    if (fullPath.startsWith(excludeDir)) continue

    // Skip components whose filename starts with the route name — they ARE the slice.
    // Example: `equipment-list-table.tsx`, `equipment-form.tsx` are part of the equipment slice
    // even though they live in src/components/office/ rather than src/app/(office)/equipment/.
    if (fullPath.startsWith(componentsDir) && entry.name.startsWith(`${routeName}-`)) {
      continue
    }

    if (entry.isDirectory()) {
      if (scanForHref(fullPath, path, excludeDir, componentsDir, routeName)) return true
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      // Skip the test file itself — it contains example hrefs in comments and would match itself.
      if (entry.name === 'office-route-reachability.test.ts') continue

      const source = readFileSync(fullPath, 'utf8')
      // Match href="/foo" but NOT href="/foo/123" or href="/foo/${id}".
      // The path must be followed by a closing delimiter: quote, backtick, or closing brace.
      // This ensures we match EXACTLY the route, not a sub-path.
      const escapedPath = path.replace(/\//g, '\\/')
      const hrefPattern = new RegExp(`href\\s*=\\s*[{\`"']\\s*${escapedPath}\\s*["\`'}]`)
      if (hrefPattern.test(source)) {
        return true
      }
    }
  }
  return false
}

describe('every top-level office route is reachable', () => {
  it('finds routes to check, so this cannot pass vacuously', () => {
    // THE GUARD ON THE GUARD. A scan that matches nothing passes every assertion below it, which is
    // the exact failure shape these structural checks exist to catch. Asserting a floor means a
    // renamed directory or a mistaken glob fails loudly rather than silently succeeding.
    //
    // Floor of 5: as of 2026-08-27, the office has 6 top-level routes (board, properties, today,
    // customers, equipment, info). A future refactor that drops below 5 is implausible, and if it
    // happens the author will see this and lower the floor.
    expect(topLevelOfficeRoutes().length).toBeGreaterThanOrEqual(5)
  })

  it('every top-level office route is either in NAV, linked from elsewhere, or explicitly exempt', () => {
    const routes = topLevelOfficeRoutes()
    const navHrefs = new Set(navItemsFromLayout())
    const unreachable: string[] = []

    for (const route of routes) {
      // Skip if in NAV.
      if (navHrefs.has(route)) continue

      // Skip if explicitly exempt.
      if (route in EXEMPT) continue

      // Skip if linked from anywhere outside its own directory.
      if (isLinkedFromElsewhere(route)) continue

      unreachable.push(route)
    }

    expect(
      unreachable,
      `these office routes have no inbound link and are not in NAV, so they are reachable only by hand-typing a URL. Either add them to NAV in src/app/(office)/layout.tsx, link them from another screen, or exempt them in this test with a written reason: ${unreachable.join(', ')}`,
    ).toEqual([])
  })

  it('every NAV item points at a route that exists', () => {
    // THE INVERSE CHECK (TURF-041). Nine of the original nav items 404'd because they pointed at
    // routes that were not built yet. This catches that: if NAV says `/schedule`, there must be a
    // page.tsx somewhere under src/app/ at that path.
    //
    // Note: NAV can legitimately include cross-group routes — `/today` is under (field) but appears
    // in the office nav because a working owner runs a route. So we check the entire app tree, not
    // just (office).
    const routes = new Set(topLevelOfficeRoutes())
    const deadLinks: string[] = []

    for (const href of navItemsFromLayout()) {
      // Skip if it's an office route we already found.
      if (routes.has(href)) continue

      // Check if it exists anywhere under src/app/ as a routable segment.
      const routeSegment = href.slice(1) // strip leading `/`
      const appDir = join(process.cwd(), 'src/app')
      let found = false

      // Look in every route group for this segment.
      for (const group of readdirSync(appDir, { withFileTypes: true })) {
        if (group.isDirectory()) {
          const candidatePath = join(appDir, group.name, routeSegment, 'page.tsx')
          try {
            readFileSync(candidatePath, 'utf8')
            found = true
            break
          } catch {
            // Not there, keep looking.
          }
        }
      }

      if (!found) {
        deadLinks.push(href)
      }
    }

    expect(
      deadLinks,
      `these NAV items point at routes that do not exist. Either build the route (add src/app/<group>${deadLinks[0]}/page.tsx) or remove the nav item: ${deadLinks.join(', ')}`,
    ).toEqual([])
  })
})
