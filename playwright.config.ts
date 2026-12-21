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
  // ASSERTION BUDGET, DROPPED FROM 15s TO 8s (TURF-046).
  //
  // The suite now runs against a built app rather than `next dev`, which removes the 6.4s cold compile
  // of `/properties/[id]` that was the proven cause of the four moving failures. The 15s budget was
  // raised to accommodate that compile cost (see TURF-046's audit history), but that cost no longer
  // exists: with the server precompiled, the 5s default is sufficient and 8s gives real margin
  // without masking latency regressions.
  //
  // NOT "raise the timeout and hope" — that antipattern is called out in `equipment.spec.ts`, where a
  // 20s wait disproved the theory because the page had genuinely rendered and the row was simply
  // absent. Here the opposite was proven, by artifact: the failing runs captured
  // `text: Loading property record`, which is `properties/[id]/loading.tsx`. The page was still
  // RENDERING when the assertion expired, and the 15s budget was needed only during on-demand
  // compilation. With a built app, assertions complete quickly and 8s is the right budget for
  // a production-shaped environment.
  expect: { timeout: 8_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [
    // Signs in through the real form once per role and saves the session (e2e/auth.setup.ts).
    // A `dependencies` entry rather than a global-setup file so it appears in the report as a
    // named step: when the session is what broke, that is the line you want to read.
    { name: 'setup', testMatch: /(auth|seed-freshness)\.setup\.ts/ },

    // `sign-in.spec.ts` is excluded from both authenticated projects: it must run signed OUT
    // (see the `signed-out` project below), and it is the one spec that deliberately trips the
    // rate limiter, which would make any test sharing its IP and window flaky.
    {
      name: 'office-desktop',
      testIgnore: /(sign-in|denied-state|public-pages)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: '.auth/office.json' },
      dependencies: ['setup'],
    },
    // Crew screens are mobile-first, so they get their own project rather than a
    // desktop run with a narrow viewport.
    {
      name: 'field-mobile',
      testIgnore: /(sign-in|denied-state|public-pages)\.spec\.ts/,
      use: { ...devices['Pixel 7'], storageState: '.auth/crew.json' },
      dependencies: ['setup'],
    },

    // `public-pages.spec.ts` (TURF-074) runs here too: it is about what a visitor with no cookie
    // sees, and a stored session would mask a public page redirecting to sign-in.
    //
    // The sign-in page itself, SIGNED OUT — `storageState` is deliberately unset. Running these
    // specs inside the projects above would redirect them straight off the page under test,
    // because /sign-in bounces an already-authenticated visitor to their role home.
    {
      name: 'signed-out',
      testMatch: /(sign-in|denied-state|public-pages)\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
  ],
  // Build and start a production server for e2e, unless E2E_BASE_URL points at an already-running one.
  // The build exercises what phase 2 actually deploys, removes the compile cost that required the
  // 15s assertion budget, and tests the service worker against real hashed assets (TURF-046).
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        // Build first, then start. The standalone server (`.next/standalone/server.js`) is the real
        // phase-2 artifact, but `next.config.ts` only emits it when NOT on Vercel (portability budget
        // rule 2). `next start` still serves correctly with `output: 'standalone'` despite printing a
        // warning — Next 16's own docs for self-hosting show the standalone server launched directly,
        // but that's a Docker-time concern. Here the simpler `next start` keeps the config identical
        // between local dev, e2e, and CI, and the warning is benign: the standalone output is still
        // produced, still used by `npm run docker:build`, and still phase 2's deployed artifact. The
        // e2e suite just doesn't exercise it directly.
        //
        // The BUILD inherits E2E_DATABASE_URL so the prerendering pass can connect (seed inspection,
        // metadata generation). If the build used one database and the server another, metadata for
        // seeded properties could prerender incorrectly.
        command: 'npm run build && npm run start',
        url: BASE_URL,
        // NEVER REUSE. This was `!process.env.CI && E2E_DATABASE_URL === undefined`, and that
        // condition was inverted in effect: it reused a running server precisely when the database
        // override was ABSENT, which is the common local case. The result was that this whole
        // `command` never ran locally — a `next dev` server left on :3000 was silently adopted, so
        // the suite kept testing dev mode while reporting green against a config that says it builds.
        //
        // MEASURED, not theorised: a board failure artifact contained `button "Open Next.js Dev
        // Tools"` and a `Loading property record` skeleton, neither of which a production build
        // emits. Worse, that dev server was on `postgres://localhost:5433/turfops` per `.env.local`
        // — a DIFFERENT DATABASE from the one the specs query — so `auth.setup.ts` failed with "that
        // email and password don't match an account" against a perfectly good app. The trap the old
        // comment described was real; the condition just guarded the wrong direction.
        //
        // Starting our own server costs ~30-60s of build. Adopting a stranger's costs a suite that
        // reports on something other than what it claims to test, which is the more expensive one.
        reuseExistingServer: false,
        // Raised to accommodate the ~30-60s build plus server start. The build is cold only once per
        // `npx playwright test` invocation, and with Next's built-in caching the rebuild is <10s if
        // nothing changed — but the first run needs the full margin.
        timeout: 180_000,
        env: E2E_DATABASE_URL === undefined ? undefined : { DATABASE_URL: E2E_DATABASE_URL },
      },
})
