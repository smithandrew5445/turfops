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

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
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
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
})
