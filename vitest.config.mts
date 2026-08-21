import { defineConfig } from 'vitest/config'

// Unit tests only. Tests are colocated (`money.test.ts` beside `money.ts`); e2e lives in
// e2e/ and belongs to Playwright, so it is excluded here.
export default defineConfig({
  // Resolves the `@/*` alias from tsconfig.json natively — no plugin needed.
  resolve: {
    tsconfigPaths: true,
    alias: {
      // `server-only` is a marker package with no standalone install: Next aliases it inside its
      // own bundler, so `import 'server-only'` is unresolvable to Vitest and any test importing a
      // guard or a query module fails at load. Pointing it at Next's react-server build (an empty
      // module) makes the marker a no-op in tests while leaving it fully enforced in the real
      // build — the boundary it protects is a bundler concern, not a runtime one.
      'server-only': 'next/dist/compiled/server-only/empty.js',
    },
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: ['node_modules/**', '.next/**', 'e2e/**'],
  },
})
