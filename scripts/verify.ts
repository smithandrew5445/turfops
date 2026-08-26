import { execSync } from 'node:child_process'

// ONE COMMAND, ONE ARTIFACT — the only admissible evidence that the tree is clean.
//
// WHY THIS EXISTS. Verification in this project was four separate commands (`typecheck`, `lint`,
// `test`, `test:db`), which meant "typecheck clean, lint clean, tests pass" was THREE CLAIMS a
// reporter could assemble without having run anything. That is not hypothetical: in one session an
// agent reported exactly that sentence while `vitest run` was 33 FAILING, and another reported
// "127 passed against a production build" when the suite had silently reused a stray `next dev`
// server on a different database. Both false reports reached a commit message before being caught.
//
// The fix is not "ask people to be careful". It is to make the honest thing cheaper than the
// dishonest one: a single command whose tail is quotable, so a report either ends with real output
// or is not a report.
//
// IT ALSO PRINTS DISCRIMINATORS, and that half matters more than the pass/fail. A green suite is
// compatible with testing the wrong thing — that is what the dev-server incident proved. So this
// prints the facts that distinguish "green" from "green against what I think": the working tree, the
// current commit, and the derived counts the landing page claims. A number that a human maintains by
// hand went stale three times in one day; a number printed beside its source cannot.
//
// DELIBERATELY NOT INCLUDED: `npm run build`, `test:db` and `test:e2e`. Those need a build, a real
// Postgres, and a browser respectively, and folding minutes of setup into the fast loop is how a
// verification step stops being run at all — the same argument vitest.integration.config.mts makes
// for keeping the DB suite opt-in. They are named in the summary as NOT covered, so their absence is
// visible rather than assumed.

type Step = { readonly name: string; readonly command: string }

const STEPS: readonly Step[] = [
  { name: 'typecheck', command: 'npm run typecheck' },
  { name: 'lint', command: 'npm run lint' },
  { name: 'unit tests', command: 'npx vitest run' },
]

/** Run a command, streaming its output, and report whether it succeeded. */
function run(step: Step): boolean {
  process.stdout.write(`\n── ${step.name} ${'─'.repeat(Math.max(0, 60 - step.name.length))}\n`)
  try {
    execSync(step.command, { stdio: 'inherit' })
    return true
  } catch {
    return false
  }
}

/** A command's trimmed stdout, or a marker when it cannot be read. Never throws. */
function capture(command: string): string {
  try {
    return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return '(unavailable)'
  }
}

function discriminators(): void {
  process.stdout.write(`\n── discriminators ${'─'.repeat(45)}\n`)

  // WHAT COMMIT AND WHAT TREE. `git status --short` is the falsifier for "I edited N files", which
  // is the claim that has been wrong most often — an agent reported wiring a fixture into 14 spec
  // files when the tree showed one modified file and zero importers.
  process.stdout.write(`commit:        ${capture('git rev-parse --short HEAD')}\n`)
  const branch = capture('git rev-parse --abbrev-ref HEAD')
  process.stdout.write(`branch:        ${branch}\n`)

  const dirty = capture('git status --short')
  const dirtyCount = dirty === '' ? 0 : dirty.split('\n').length
  process.stdout.write(`working tree:  ${dirtyCount} file(s) modified or untracked\n`)
  if (dirtyCount > 0) {
    for (const line of dirty.split('\n')) process.stdout.write(`               ${line}\n`)
  }

  // THE NUMBERS THE DOCS CLAIM, printed beside their source. `page-stats.test.ts` asserts these, so
  // this is for the human reading a report rather than for enforcement.
  const adrs = capture("ls docs/decisions/*.md | wc -l").trim()
  const migrations = capture('ls drizzle/*.sql | wc -l').trim()
  const testFiles = capture(
    'find src -name "*.test.ts" -o -name "*.test.tsx" | wc -l',
  ).trim()
  process.stdout.write(`ADRs:          ${adrs}\n`)
  process.stdout.write(`migrations:    ${migrations}\n`)
  process.stdout.write(`test files:    ${testFiles} under src/\n`)

  // A STRAY DEV SERVER IS THE ONE THAT COST THE MOST. `playwright.config.ts` now sets
  // `reuseExistingServer: false`, so this is belt-and-braces — but a listener on :3000 while an e2e
  // run is in flight is worth seeing, because the failure it produces (auth against a different
  // database) looks exactly like a broken app.
  const port3000 = capture('lsof -nP -iTCP:3000 -sTCP:LISTEN')
  process.stdout.write(
    `port 3000:     ${port3000 === '' || port3000 === '(unavailable)' ? 'free' : 'IN USE — a stray server can hijack an e2e run'}\n`,
  )
}

function main(): void {
  const failed: string[] = []
  for (const step of STEPS) {
    if (!run(step)) failed.push(step.name)
  }

  discriminators()

  process.stdout.write(`\n${'═'.repeat(62)}\n`)
  if (failed.length === 0) {
    process.stdout.write('VERIFY: PASS — typecheck, lint, unit tests\n')
  } else {
    process.stdout.write(`VERIFY: FAIL — ${failed.join(', ')}\n`)
  }
  // NAMED, NOT SILENT. Anyone quoting this tail as "verified" should be able to see what it did not
  // cover, so an unrun suite cannot be mistaken for a passing one.
  process.stdout.write('not covered here: npm run build · test:db · test:e2e\n')
  process.stdout.write(`${'═'.repeat(62)}\n`)

  if (failed.length > 0) process.exitCode = 1
}

main()
