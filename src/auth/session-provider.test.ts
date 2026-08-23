import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  clearSessionProviderWiring,
  denyAllSessionProvider,
  getSessionProvider,
  resetSessionProvider,
  setSessionProvider,
  setSessionProviderInstaller,
  type SessionProvider,
} from './session-provider'

// THE WIRING SEAM, AND THE PRODUCTION BUG IT NOW SURVIVES.
//
// This module's whole job is to answer "where does a session come from" exactly once per process,
// fail closed if nobody said, and stay injectable so guards are testable without a cookie jar.
//
// It has now been broken TWICE by the same underlying fact — that a Next module is evaluated more
// than once — at two different granularities:
//
//   1. PER MODULE INSTANCE (TURF-021). `register()` set the provider in one instance of this module
//      while pages read `getSessionProvider()` from another. Fixed with a `globalThis` Symbol key.
//   2. PER SERVERLESS ISOLATE (TURF-041, found on the first Vercel deployment). Each route is its
//      own function with its own `globalThis`, so `register()` may never have run where the request
//      is served. A `globalThis` key cannot fix this: there is no shared process to hold the value.
//
// Fix 2 is the lazy installer: the READ path stops depending on a prior write having happened.
//
// WHY THIS NEEDS A TEST AT ALL, given 116 Playwright tests missed it: locally there IS one
// long-lived process, so `register()` always ran and the eager path always won. The bug is only
// reachable when the read happens in an isolate that was never injected — which is what the first
// test below simulates directly, and the only way to catch this class without deploying.

const fakeSession = {
  userId: 'u1',
  email: 'office@example.com',
  name: 'Office',
  role: 'office' as const,
  assignedCrew: null,
  expiresAt: new Date('2099-01-01'),
}

const realProvider: SessionProvider = { async getSession() { return fakeSession } }

afterEach(() => {
  clearSessionProviderWiring()
  vi.restoreAllMocks()
})

describe('an isolate where register() never ran', () => {
  it('still resolves a session, via the lazy installer', async () => {
    // THE REGRESSION. This is the deployed failure reproduced: no `setSessionProvider` call at all,
    // exactly as in a fresh serverless isolate, and only the installer registered.
    clearSessionProviderWiring()
    setSessionProviderInstaller(() => realProvider)

    expect(await getSessionProvider().getSession()).toEqual(fakeSession)
  })

  it('denies when NOTHING is wired, which is the property that must not regress', async () => {
    // The fail-closed default is the reason this seam is safe to make lazy. If this ever passes a
    // session, the lazy path has become a way to be authorized by accident.
    clearSessionProviderWiring()

    expect(getSessionProvider()).toBe(denyAllSessionProvider)
    expect(await getSessionProvider().getSession()).toBeNull()
  })

  it('denies rather than throwing when the installer itself fails', async () => {
    // A broken wiring step must not turn every page into a 500. An unauthenticated visitor's first
    // load should be a sign-in prompt, not an error screen — and a crew tablet mid-route even more so.
    clearSessionProviderWiring()
    setSessionProviderInstaller(() => {
      throw new Error('database unreachable at construction')
    })

    expect(await getSessionProvider().getSession()).toBeNull()
  })

  it('builds the provider ONCE per isolate, not once per request', async () => {
    // The installer result is cached through `setSessionProvider`. Without that, every guarded read
    // on every page would reconstruct the provider — cheap here, but it is the kind of per-request
    // work that quietly becomes a connection per request.
    clearSessionProviderWiring()
    const build = vi.fn(() => realProvider)
    setSessionProviderInstaller(build)

    await getSessionProvider().getSession()
    await getSessionProvider().getSession()
    await getSessionProvider().getSession()

    expect(build).toHaveBeenCalledTimes(1)
  })
})

describe('an explicitly injected provider always wins', () => {
  it('is preferred over the installer', async () => {
    // Tests and the demo seed inject directly, and that must keep beating any real installer left
    // registered by production wiring — otherwise a test could silently hit the database.
    const injected: SessionProvider = { async getSession() { return null } }
    setSessionProviderInstaller(() => realProvider)
    setSessionProvider(injected)

    expect(getSessionProvider()).toBe(injected)
  })

  it('resetSessionProvider pins deny-all rather than falling through to the installer', async () => {
    // Deliberate: a test that resets and then expects denial must not inherit an installer left
    // behind by another test file sharing the process. `clearSessionProviderWiring` is the stronger
    // reset for tests that want the truly-unwired state.
    setSessionProviderInstaller(() => realProvider)
    setSessionProvider(realProvider)
    resetSessionProvider()

    expect(getSessionProvider()).toBe(denyAllSessionProvider)
    expect(await getSessionProvider().getSession()).toBeNull()
  })
})
