// Next 16 calls `register()` EXACTLY ONCE per server instance, before the first request is
// handled (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/
// instrumentation.md). That is the property we need: the session provider must be installed
// before any guard can run, and installing it from a layout or a route module would make it
// depend on which route happened to be imported first.

export async function register() {
  // EDGE IS SKIPPED DELIBERATELY. `src/proxy.ts` runs on the edge runtime, where there is no
  // database connection — and the session provider's whole job is to reach Postgres. The proxy
  // was never the security boundary (docs/security-baseline.md § 2); it only checks whether a
  // cookie is present. Importing the provider there would pull `postgres` into an edge bundle.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  // Dynamic import, not a top-level one. `better-auth.ts` is `server-only` and reaches
  // `src/db/client.ts`; a static import would place both in the module graph of every runtime
  // this file is evaluated in, including edge.
  const { setSessionProvider } = await import('./auth/session-provider')
  const { betterAuthSessionProvider } = await import('./auth/better-auth-session-provider')

  // Replaces `denyAllSessionProvider`. Until this line runs, every guard denies — which is the
  // correct order of operations: the fail-closed default is what is in place during startup.
  setSessionProvider(betterAuthSessionProvider)
}
