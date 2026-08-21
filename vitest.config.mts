import { defineConfig } from 'vitest/config'

// Unit tests only. Tests are colocated (`money.test.ts` beside `money.ts`); e2e lives in
// e2e/ and belongs to Playwright, so it is excluded here.
export default defineConfig({
  // Resolves the `@/*` alias from tsconfig.json natively — no plugin needed.
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: ['node_modules/**', '.next/**', 'e2e/**'],
  },
})
