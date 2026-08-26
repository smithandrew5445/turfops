import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

// EVERY E2E SPEC MUST IMPORT THE FIXTURE, asserted rather than remembered.
//
// THE INCIDENT. `e2e/fixtures.ts` wraps `test` so that a `pageerror` or an unexpected `console.error`
// FAILS the test — the mechanism that converted ambient console noise into an assertion and
// immediately found TURF-054 (a `getServerSnapshot` returning a fresh object on every call, warning
// on every field page load for as long as the hook had existed).
//
// It was reported as wired into all 14 spec files. It was wired into none: `git status` showed one
// modified file and `grep` found zero importers. **The fixture existed and caught nothing**, which is
// worse than not having it, because the repo then reads as if that whole class of bug is covered.
//
// A spec that imports `test` from '@playwright/test' directly is not a syntax error, is not a lint
// error, and passes its own assertions perfectly well. Nothing about it looks wrong. So the only
// thing that can hold the invariant is a check, and this is it — the same source-scanning shape as
// `src/app/route-caching.test.ts` and `src/lib/auth/route-policy.test.ts`.
//
// WHY THIS LIVES IN THE UNIT SUITE rather than in e2e: it must fail in the fast loop that actually
// gets run, and it needs no browser — it reads files. It also means adding a 15th spec without the
// fixture fails in seconds rather than shipping a silent hole.

const E2E_DIR = join(process.cwd(), 'e2e')

/**
 * Files exempt from the rule, each with the reason.
 *
 * `auth.setup.ts` is a SETUP project, not a spec — it signs in through the real form to produce
 * `storageState`, and it deliberately imports `test as setup` from Playwright directly. Failing a
 * sign-in step on incidental console noise would break every project that depends on it, so the
 * fixture is correctly absent there.
 */
const EXEMPT = new Set(['auth.setup.ts'])

function specFiles(): readonly string[] {
  return readdirSync(E2E_DIR)
    .filter((name) => name.endsWith('.spec.ts'))
    .filter((name) => !EXEMPT.has(name))
    .sort()
}

describe('the e2e pageerror fixture is actually wired in', () => {
  it('finds spec files to check, so this test cannot pass vacuously', () => {
    // THE GUARD ON THE GUARD. A glob that matches nothing passes every `for` loop below it, which is
    // exactly the failure mode this file exists to prevent — a check that reports success while
    // checking nothing. Asserting a floor means a renamed directory fails loudly.
    expect(specFiles().length).toBeGreaterThanOrEqual(10)
  })

  it('every spec imports test and expect from ./fixtures, not from @playwright/test', () => {
    const offenders: string[] = []

    for (const name of specFiles()) {
      const source = readFileSync(join(E2E_DIR, name), 'utf8')

      // The fixture re-exports `expect` alongside the wrapped `test`, so a correct spec takes both
      // from './fixtures' and mentions '@playwright/test' only for TYPE imports (several specs
      // legitimately do, e.g. `import type { APIRequestContext }`).
      const importsFixture = /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*'\.\/fixtures'/.test(source)
      const importsPlaywrightValue =
        /import\s*\{(?![^}]*\btype\b)[^}]*\b(test|expect)\b[^}]*\}\s*from\s*'@playwright\/test'/.test(
          source,
        )

      if (!importsFixture || importsPlaywrightValue) {
        offenders.push(name)
      }
    }

    expect(
      offenders,
      `these e2e specs bypass e2e/fixtures.ts, so pageerror and console.error are NOT failing their tests: ${offenders.join(', ')}`,
    ).toEqual([])
  })
})
