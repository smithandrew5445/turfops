import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

// NO SESSION-DEPENDENT ROUTE MAY BE STATICALLY PRERENDERED (TURF-041).
//
// THE PRODUCTION FAILURE THIS GUARDS. The first Vercel deployment served /board, /properties,
// /customers and /equipment from the CDN as build-time HTML — `x-nextjs-prerender: 1`,
// `x-vercel-cache: HIT`. A request carrying a valid session cookie never reached a server, so it
// received the page as rendered at BUILD time, which said "You're signed out". Sign-in worked, the
// session row in Postgres was correct, and `/api/auth/get-session` resolved the same cookie fine —
// which is what made it look like an auth bug for two rounds of debugging rather than a caching one.
//
// WHY NEXT CANNOT INFER THIS ITSELF, which is why a test is the right remedy: the session is read
// through `getSessionProvider()`, a `globalThis` indirection that exists to survive Next's module
// duplication (see src/auth/session-provider.ts). Static analysis cannot see through it to the
// `headers()` call inside, so these pages look like pure functions of no input and get prerendered.
// Any future page under these segments inherits the same blind spot.
//
// WHY NOT A PLAYWRIGHT TEST: `next dev` never serves a prerender, so the browser suite is
// structurally incapable of catching this — the same reason 116 passing e2e tests missed it. This
// asserts the CONFIGURATION instead, which is checkable without a build or a deployment.
//
// THE SIGNED-OUT SHELL WAS THE HARMLESS OUTCOME. The identical mechanism, with a page prerendered
// while a session happened to resolve, puts one user's data in a shared CDN cache — which
// docs/security-baseline.md forbids outright. On the crew side it would be one crew's route served
// to another, defeating the per-viewer money redaction at the same time.

const APP = join(process.cwd(), 'src', 'app')

/**
 * Route groups whose every page renders per-user data.
 *
 * `(public)` is deliberately absent: the landing page and sign-in are the same for everyone and
 * SHOULD be static — that is what makes the demo's first paint fast on a cold free-tier database.
 */
const SESSION_SCOPED_GROUPS = ['(office)', '(field)'] as const

function layoutFor(group: string): string {
  return readFileSync(join(APP, group, 'layout.tsx'), 'utf8')
}

/** Every `page.tsx` beneath a directory, recursively. */
function pagesUnder(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      found.push(...pagesUnder(path))
    } else if (entry === 'page.tsx') {
      found.push(path)
    }
  }
  return found
}

describe('session-scoped route groups opt out of static rendering', () => {
  it.each(SESSION_SCOPED_GROUPS)('%s declares force-dynamic at its layout root', (group) => {
    // AT THE LAYOUT, not on each page, and that is the point of asserting it here: the whole segment
    // inherits it, so a page added in a future slice is covered the day it exists rather than the day
    // its author remembers. A per-page declaration would be one forgotten export away from silently
    // serving cached per-user HTML again.
    expect(layoutFor(group)).toMatch(/export const dynamic = 'force-dynamic'/)
  })

  it.each(SESSION_SCOPED_GROUPS)('%s has no page overriding the inherited setting', (group) => {
    // A page may narrow its parent's caching, so the layout guarantee is only as strong as the
    // absence of a contradicting export below it. Catches `dynamic = 'force-static'`, and also a
    // `revalidate` — an ISR window on a per-user page is the same defect with a timer on it.
    const offenders = pagesUnder(join(APP, group)).filter((path) => {
      const source = readFileSync(path, 'utf8')
      return (
        /export const dynamic\s*=\s*'(force-static|error)'/.test(source) ||
        /export const revalidate\s*=/.test(source)
      )
    })

    expect(offenders).toEqual([])
  })

  it('finds real pages, so the sweep cannot pass by looking at nothing', () => {
    // The guard above returns an empty array both when every page is correct and when the directory
    // walk is broken. This distinguishes the two.
    for (const group of SESSION_SCOPED_GROUPS) {
      expect(pagesUnder(join(APP, group)).length, group).toBeGreaterThan(0)
    }
  })
})
