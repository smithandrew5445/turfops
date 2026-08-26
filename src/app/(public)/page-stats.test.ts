import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { visitRows } from '@/db/seed/data'

// THE LANDING PAGE'S NUMBERS, DERIVED INSTEAD OF TRUSTED.
//
// WHY THIS TEST EXISTS, and it is a process failure rather than a code one. The landing page states
// four counts about this repo to a reader whose whole reason for being there is judging whether the
// work is rigorous. Every one of them was hand-typed, so every one drifted:
//
//   - it claimed 747 tests / 20 files when there were 1559 / 54 (TURF-041 defect 4)
//   - corrected to 1559 / 54, which went stale the same day
//   - corrected to 1581 / 58, which went stale FOUR HOURS LATER in the very commit that made it
//     stale — that commit's own message says "1597 unit tests, up from 1581"
//   - and it said 70 seeded visits against 71 for long enough that nobody noticed
//
// Three hand-corrections in one day, each one immediately wrong again. The pattern is not
// carelessness; it is that a number in prose has nothing checking it, so the only thing standing
// between the page and a lie is whoever last happened to look.
//
// A `redline` retro put it as: this project reliably DETECTS staleness and reliably fails to convert
// detection into enforcement. This file is that conversion for the one case where a wrong number is
// most expensive — the page a hiring manager reads before deciding whether to click anything.
//
// THE PATTERN IS ALREADY IN THIS REPO. `src/app/route-caching.test.ts` and
// `src/lib/auth/route-policy.test.ts` both scan the source tree and assert a structural invariant.
// This is the same move applied to prose.
//
// WHY NOT DERIVE THE NUMBERS AT RENDER TIME instead: counting ADRs and migrations at build time is
// cheap and honest, but the TEST COUNT is not — deriving it would mean running the suite inside a page
// render. So the numbers stay literals and a test holds them to account, which is the same trade
// `upload-config.test.ts` makes for the proxy body limit.

const PAGE_PATH = join(process.cwd(), 'src/app/(public)/page.tsx')

/** Every `<Stat value="N" label="..." />` on the page, keyed by a distinctive word from its label. */
function statsFromPage(): Map<string, string> {
  const source = readFileSync(PAGE_PATH, 'utf8')
  const stats = new Map<string, string>()
  const pattern = /<Stat\s+value="([^"]+)"\s+label="([^"]+)"/g
  for (const match of source.matchAll(pattern)) {
    stats.set(match[2]!, match[1]!)
  }
  return stats
}

function statMatching(fragment: RegExp): { label: string; value: string } {
  const entries = [...statsFromPage()].filter(([label]) => fragment.test(label))
  // Exactly one, so a second stat mentioning the same word cannot make this assert against the wrong
  // one — and so REMOVING a stat fails loudly rather than silently skipping its check.
  expect(entries, `expected exactly one <Stat> whose label matches ${fragment}`).toHaveLength(1)
  const [label, value] = entries[0]!
  return { label, value }
}

function countFiles(dir: string, extension: string): number {
  return readdirSync(join(process.cwd(), dir)).filter((name) => name.endsWith(extension)).length
}

describe('the landing page states numbers that are actually true', () => {
  it('counts architecture decision records', () => {
    const { value } = statMatching(/decision records/i)
    expect(Number(value)).toBe(countFiles('docs/decisions', '.md'))
  })

  it('counts migrations', () => {
    const { value } = statMatching(/migrations/i)
    expect(Number(value)).toBe(countFiles('drizzle', '.sql'))
  })

  it('counts seeded visits', () => {
    // Derived from the seed module the rows are actually built from, so adding a visit updates the
    // page's obligation automatically. This one was silently wrong at 70 against 71.
    const { value } = statMatching(/seeded visits/i)
    expect(Number(value)).toBe(visitRows.length)
  })

  it('states a test count and file count in a form this test can check', () => {
    // THE HARD ONE, AND DELIBERATELY WEAKER THAN THE OTHERS. A test cannot count the suite it is part
    // of without running it, so this cannot assert the true number. What it CAN do is refuse the
    // failure mode that actually happened: a number that drifts far from reality and sits there.
    //
    // The floor is this file's own count of test FILES, which is a real lower bound — the page must
    // not claim fewer test files than exist on disk. Combined with the label check below, a stale
    // count survives only while it is still plausible, and a badly stale one fails.
    const { value, label } = statMatching(/unit tests/i)
    const claimedFiles = Number(/(\d+)\s*files/.exec(label)?.[1])
    expect(Number.isFinite(claimedFiles), `label should state a file count: ${label}`).toBe(true)

    const actualFiles = countTestFiles(join(process.cwd(), 'src'))
    expect(
      claimedFiles,
      `the page claims ${claimedFiles} test files; ${actualFiles} exist under src/. Update src/app/(public)/page.tsx.`,
    ).toBe(actualFiles)

    // And the test count must at least exceed the file count, which catches a transposition or a
    // number left over from an earlier era (747 against 54 files was the original defect).
    expect(Number(value)).toBeGreaterThan(actualFiles)
  })
})

/** Colocated `*.test.ts`/`*.tsx` under a directory, recursively — the unit suite's own `include`. */
function countTestFiles(dir: string): number {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      total += countTestFiles(join(dir, entry.name))
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      total += 1
    }
  }
  return total
}
