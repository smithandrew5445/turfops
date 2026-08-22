import { defineConfig } from 'drizzle-kit'

// Schema design belongs to `bedrock`. This file only wires drizzle-kit to plain Postgres.
export default defineConfig({
  dialect: 'postgresql',
  // Excludes colocated `*.test.ts`: drizzle-kit require()s every match as CommonJS, and a
  // test file importing vitest hard-fails generation ("Vitest cannot be imported in a
  // CommonJS module"). Standards put unit tests beside their source, so the glob has to
  // filter rather than the tests move.
  schema: './src/db/schema/!(*.test).ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
  strict: true,
  verbose: true,
})
