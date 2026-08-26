import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

// NO TEST IN THE FAST SUITE MAY OPEN A DATABASE CONNECTION.
//
// THE INCIDENT. TURF-019's first implementation put four DB-touching test files under `src/`, and
// `npx vitest run` went from green to **33 failures** with `DATABASE_URL is not set`. Worse than the
// noise: two of those files were the previously database-FREE TURF-052 boundary tests, so a feature's
// unit tests silently acquired a dependency on Postgres AND on rate-limiter state, making them
// order-dependent.
//
// WHY A CHECK RATHER THAN A CONVENTION. `vitest.config.mts` has `include: ['src/**/*.test.{ts,tsx}']`,
// so a DB test under `src/` is not a mistake the config rejects — it is a mistake the config
// ADMITS. The integration suite exists precisely so the fast loop stays ~2s and mock-only, and its own
// header explains why: "folding a suite that creates a database into it would make the fast loop slow,
// and a slow loop is one people stop running." Nothing enforced that boundary until now.
//
// The rule: real-Postgres tests live in `integration/` behind `npm run test:db`. Unit tests mock.
//
// Same source-scanning shape as `src/app/route-caching.test.ts`. It reads files, needs no database,
// and fails in seconds — which is the point, since the failure it prevents is a slow suite.

const SRC_DIR = join(process.cwd(), 'src')

/**
 * Imports that mean "this test talks to a real database".
 *
 * `@/db/client` is the Drizzle singleton; `postgres` is the raw driver the e2e and integration helpers
 * use deliberately. A unit test needing either is a unit test in the wrong directory.
 *
 * NOT listed: `@/db/schema/*`. Importing a table definition is how a mocked test states what shape it
 * expects, and it opens no connection — banning it would push authors toward duplicating column names
 * as strings, which is worse.
 */
const DATABASE_IMPORTS = [/from\s+'@\/db\/client'/, /from\s+'postgres'/]

function testFilesUnder(dir: string): readonly string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...testFilesUnder(path))
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      found.push(path)
    }
  }
  return found
}

describe('the fast unit suite stays database-free', () => {
  it('finds test files to check, so this cannot pass vacuously', () => {
    // The same guard-on-the-guard as the e2e fixture check: a scan that matches nothing passes every
    // assertion below it, which is the exact failure shape these checks exist to catch.
    expect(testFilesUnder(SRC_DIR).length).toBeGreaterThanOrEqual(40)
  })

  it('no test under src/ imports the db client or the raw postgres driver', () => {
    const offenders: string[] = []

    for (const path of testFilesUnder(SRC_DIR)) {
      const source = readFileSync(path, 'utf8')
      if (DATABASE_IMPORTS.some((pattern) => pattern.test(source))) {
        offenders.push(path.replace(`${process.cwd()}/`, ''))
      }
    }

    expect(
      offenders,
      `these tests open a real database from the FAST suite, which breaks it for anyone without DATABASE_URL set. Move them to integration/ and run with \`npm run test:db\`: ${offenders.join(', ')}`,
    ).toEqual([])
  })
})
