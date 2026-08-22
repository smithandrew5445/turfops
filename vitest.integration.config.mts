import { loadEnvFile } from 'node:process'

import { defineConfig } from 'vitest/config'

// LOADS .env INTO THE TEST PROCESS, for the same reason playwright.config.ts does: `next dev` reads
// `.env` for the app, but Vitest's own process does not — so the harness saw no `DATABASE_URL` and
// refused to run. Node's built-in `loadEnvFile` rather than a dotenv dependency; wrapped because `.env`
// is legitimately absent in CI, where the variables are already set in the environment.
try {
  loadEnvFile('.env')
} catch {
  // Already-set environment variables are the CI path. Nothing to do.
}

// INTEGRATION TESTS — the ones that open a real Postgres connection (TURF-034).
//
// A SEPARATE CONFIG, not a second `include` in the unit one, and the reason is the property worth
// protecting: `npm test` runs 1391 mocked tests in about two seconds, and that speed is why they get run
// on every change. Folding a suite that creates a database into it would make the fast loop slow, and a
// slow loop is one people stop running.
//
// So this is OPT-IN BY NAME (`npm run test:db`). It answers the question mocks structurally cannot —
// "will Postgres accept this" — and it does not replace the unit suite, which answers "does my code do
// what I told it to". Three defects shipped because only the second question was ever asked.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      // Same reason as the unit config: `server-only` is a marker Next aliases inside its own bundler,
      // so it is unresolvable to Vitest and any query module importing it fails at load.
      'server-only': 'next/dist/compiled/server-only/empty.js',
    },
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['integration/**/*.test.ts'],
    exclude: ['node_modules/**', '.next/**', 'e2e/**', 'src/**'],

    // ONE FILE AT A TIME, AND THIS IS NOT CAUTION. Every file in this suite shares one scratch database,
    // and TURF-039 cost three days to a race between two Playwright projects mutating shared rows
    // concurrently. The same shape is available here for free, so it is closed by construction rather
    // than by each author remembering to isolate. The suite is small and I/O-bound; parallelism would
    // buy a second or two and cost the determinism that is the entire point of running against real
    // Postgres.
    fileParallelism: false,

    // Creating a database and replaying seven migrations is slower than a mocked assertion, and a
    // cold-start connection on a loaded machine is slower again. 60s is generous on purpose: a timeout
    // that fires under load reads as a defect and sends the next person hunting a bug that is not there.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
})
