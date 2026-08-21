import { defineConfig } from 'drizzle-kit'

// Schema design belongs to `bedrock`. This file only wires drizzle-kit to plain Postgres.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
  strict: true,
  verbose: true,
})
