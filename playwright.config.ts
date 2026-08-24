import { loadEnvFile } from 'node:process'
import { defineConfig, devices } from '@playwright/test'

// LOADS .env INTO THE TEST PROCESS ITSELF.
//
// `next dev` reads .env for the app, but Playwright's own workers are a separate process and did not —
// so `e2e/restore-visits.ts` (which snapshots and restores the seeded visit rows around the offline
// spec) had no DATABASE_URL and failed to connect. Node's built-in `loadEnvFile` rather than a dotenv
// dependency; wrapped because .env is legitimately absent in CI, where the variables are already set
// in the environment.
try {
  loadEnvFile('.env')
} catch {
  // Already-set environment variables are the CI path. Nothing to do.
}

const PORT = 3000
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`

// THE SUITE WRITES, SO IT SHOULD NOT WRITE TO THE BUSINESS DATABASE (TURF-039).
//
// Every writing spec contends with every other one plus whatever the dev server is doing, all in one
// database. The `E2E-` prefix scheme (e2e/test-prefix.ts) makes those rows DISTINGUISHABLE; it does
// not make them ISOLATED, and the difference showed up as the equipment duplicate-name test failing
// roughly half of all parallel runs while passing 103/103 under `--workers=1`.
//
// `E2E_DATABASE_URL` points the suite AND the dev server it starts at `turfops_demo` instead. Opt-in
// rather than defaulted, deliberately: silently redirecting the database out from under someone
// debugging against their own data is worse than a flag they have to set, and a wrong default here
// writes test rows into the owner's records.
//
// Not a hardcoded name: the same variable serves CI, where the disposable database has whatever name
// the runner gave it. The destructive guard still refuses anything not recognised as disposable
// (src/db/destructive/allowed-database.ts), so a typo cannot aim the suite's cleanup at `turfops`.
const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL
if (E2E_DATABASE_URL !== undefined && E2E_DATABASE_URL !== '') {
  // Set on this process so the specs' own `connect()` helpers pick it up, and passed to the dev
  // server below so the app under test reads the same rows the specs are asserting about. Those two
  // disagreeing would be worse than the race it fixes.
  process.env.DATABASE_URL = E2E_DATABASE_URL
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  // ASSERTION BUDGET, RAISED FROM THE 5s DEFAULT (TURF-046).
  //
  // NOT "raise the timeout and hope" — that antipattern is called out in `equipment.spec.ts`, where a
  // 20s wait disproved the theory because the page had genuinely rendered and the row was simply
  // absent. Here the opposite is proven, by artifact: the failing runs captured
  // `text: Loading property record`, which is `properties/[id]/loading.tsx`. The page was still
  // RENDERING when the assertion expired.
  //
  // The cause is `next dev` compiling routes on demand while five workers compete for the same server.
  // `/properties/[id]` measures 6.4s cold against a 5s budget, so whichever booking assertion happens
  // to land during a compile is the one that fails — which is why the failing pair MOVED between runs
  // and looked like a data race for two days.
  //
  // 15s is the assertion budget only; the per-test timeout is untouched, so a genuinely hung test still
  // fails at the normal point rather than being masked. The more honest fix is running e2e against
  // `next build && next start`, which removes the compile cost entirely instead of waiting it out —
  // filed in TURF-046 rather than done here, because it changes what the suite is testing.
  expect: { timeout: 15_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [
    // Signs in through the real form once per role and saves the session (e2e/auth.setup.ts).
    // A `dependencies` entry rather than a global-setup file so it appears in the report as a
    // named step: when the session is what broke, that is the line you want to read.
    { name: 'setup', testMatch: /auth\.setup\.ts/ },

    // `sign-in.spec.ts` is excluded from both authenticated projects: it must run signed OUT
    // (see the `signed-out` project below), and it is the one spec that deliberately trips the
    // rate limiter, which would make any test sharing its IP and window flaky.
    {
      name: 'office-desktop',
      testIgnore: /(sign-in|denied-state)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: '.auth/office.json' },
      dependencies: ['setup'],
    },
    // Crew screens are mobile-first, so they get their own project rather than a
    // desktop run with a narrow viewport.
    {
      name: 'field-mobile',
      testIgnore: /(sign-in|denied-state)\.spec\.ts/,
      use: { ...devices['Pixel 7'], storageState: '.auth/crew.json' },
      dependencies: ['setup'],
    },

    // The sign-in page itself, SIGNED OUT — `storageState` is deliberately unset. Running these
    // specs inside the projects above would redirect them straight off the page under test,
    // because /sign-in bounces an already-authenticated visitor to their role home.
    {
      name: 'signed-out',
      testMatch: /(sign-in|denied-state)\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
  ],
  // Reuse a running dev server locally; start one in CI.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run dev',
        url: BASE_URL,
        // `reuseExistingServer` and `E2E_DATABASE_URL` INTERACT, and the interaction is a trap worth
        // naming: an already-running dev server is on whatever database ITS environment gave it, so
        // reusing one while the specs read `turfops_demo` would have the app and the assertions
        // looking at different rows. When redirecting the database, do not reuse — start a server
        // that inherits the override below.
        reuseExistingServer: !process.env.CI && E2E_DATABASE_URL === undefined,
        timeout: 120_000,
        env: E2E_DATABASE_URL === undefined ? undefined : { DATABASE_URL: E2E_DATABASE_URL },
      },
})
