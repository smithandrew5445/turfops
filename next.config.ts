import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // PORTABILITY BUDGET rule 2: 'standalone' emits a self-contained server bundle so the
  // same Docker image runs on a $5/mo VPS via `docker compose up`. Without this the
  // phase-2 move off Vercel is a rewrite instead of a config change. Do not remove.
  output: 'standalone',

  // Pin the file-tracing root to this project. Next otherwise walks up looking for a
  // workspace root, and any stray lockfile in a parent directory (a home-directory
  // package-lock.json will do it) silently nests the standalone output under the inferred
  // path — so .next/standalone/server.js is missing and the Docker COPY produces an image
  // that cannot boot. Pinning it makes the build identical on any machine and in CI.
  outputFileTracingRoot: __dirname,
}

export default nextConfig
