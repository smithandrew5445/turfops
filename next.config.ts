import type { NextConfig } from 'next'

// VERCEL BUILDS ITSELF, AND FIGHTING IT BREAKS THE BUILD.
//
// Vercel injects its own configuration during `vercel build` — the build log says so out loud:
// "Applying modifyConfig from Vercel". It sets up output file tracing for its own serverless
// packaging, and our `standalone` + pinned tracing root then describe a different layout than the
// one its packaging step goes looking for. The result is a build that compiles, typechecks and
// prerenders all 18 pages successfully and then dies at the very last step:
//
//   Error: ENOENT: no such file or directory, open '/vercel/path0/.next/next-server.js.nft.json'
//
// Both settings are correct and necessary OFF Vercel, and neither is safe to simply delete —
// `output: 'standalone'` IS rule 2 of the portability budget, and `outputFileTracingRoot` is what
// stops a stray parent lockfile silently nesting the standalone output somewhere the Dockerfile's
// COPY cannot find (see below). So they are applied everywhere EXCEPT on Vercel's own builder.
//
// `process.env.VERCEL` is set to '1' by Vercel during builds and at runtime. Deliberately not
// `VERCEL_ENV`, which is absent in some build contexts.
const onVercel = process.env.VERCEL === '1'

const nextConfig: NextConfig = {
  // PORTABILITY BUDGET rule 2: 'standalone' emits a self-contained server bundle so the
  // same Docker image runs on a $5/mo VPS via `docker compose up`. Without this the
  // phase-2 move off Vercel is a rewrite instead of a config change.
  //
  // SKIPPED ON VERCEL ONLY, and this does not weaken the rule. The Docker image is built from this
  // same config by `npm run docker:build`, where VERCEL is unset — so the standalone output is still
  // produced, still maintained, and still the artifact phase 2 deploys. What is skipped is asking
  // Vercel to produce an artifact Vercel does not use, which is what broke the build.
  //
  // TURF-042 is the ticket that actually boots that image and proves this claim.
  ...(onVercel ? {} : { output: 'standalone' as const }),

  // Pin the file-tracing root to this project. Next otherwise walks up looking for a
  // workspace root, and any stray lockfile in a parent directory (a home-directory
  // package-lock.json will do it) silently nests the standalone output under the inferred
  // path — so .next/standalone/server.js is missing and the Docker COPY produces an image
  // that cannot boot. Pinning it makes the build identical on any machine and in CI.
  //
  // Also skipped on Vercel: it manages its own tracing root, and overriding it is half of the
  // ENOENT above.
  ...(onVercel ? {} : { outputFileTracingRoot: __dirname }),
}

export default nextConfig
