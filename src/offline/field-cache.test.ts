import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  announcePinnedArticles,
  announceViewer,
  purgeFieldCache,
  registerFieldCache,
} from './field-cache'

// WHAT THESE PROVE, and it is deliberately not "a mock was called" (docs/standards.md § Testing).
// The behaviour under test is the CONTRACT with the service worker plus the fail-closed rule, and
// both are observable: which message the worker receives, and that an unsupported browser degrades
// to doing nothing rather than throwing and taking the crew screen down with it.
//
// The worker itself (public/sw.js) is not exercised here — it needs a real CacheStorage and a real
// registration, which is what the e2e spec provides. This file covers the page's side.

type Message = { type: string; role?: string; slugs?: readonly string[] }

function installServiceWorker(options: { active?: boolean } = {}) {
  const messages: Message[] = []
  const active = options.active === false ? null : { postMessage: (m: Message) => messages.push(m) }
  const registration = { active }

  const serviceWorker = {
    register: vi.fn(async () => registration),
    getRegistration: vi.fn(async () => registration),
    ready: Promise.resolve(registration),
  }

  vi.stubGlobal('navigator', { serviceWorker })
  return { messages, serviceWorker }
}

const deletedCaches: string[] = []

function installCacheStorage(names: string[]) {
  deletedCaches.length = 0
  vi.stubGlobal('caches', {
    keys: async () => names,
    delete: async (name: string) => {
      deletedCaches.push(name)
      return true
    },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('registerFieldCache', () => {
  it('registers the worker and tells it the viewer role', async () => {
    const { messages, serviceWorker } = installServiceWorker()
    installCacheStorage([])

    await registerFieldCache('crew')

    expect(serviceWorker.register).toHaveBeenCalledWith('/sw.js', {
      scope: '/',
      // 'none' so a corrected caching policy can reach a device already carrying the old worker.
      updateViaCache: 'none',
    })
    expect(messages).toEqual([{ type: 'turfops:viewer', role: 'crew' }])
  })

  it('does nothing at all on a browser without service workers, rather than throwing', async () => {
    // The fail-closed direction: no worker means the route is never cached, which costs the offline
    // boot and leaks nothing. What must NOT happen is an exception reaching the crew screen.
    vi.stubGlobal('navigator', {})
    await expect(registerFieldCache('crew')).resolves.toBeUndefined()
  })

  it('swallows a registration failure', async () => {
    // Real cases: an http:// origin that is not localhost, private mode, an enterprise policy.
    vi.stubGlobal('navigator', {
      serviceWorker: {
        register: vi.fn(async () => {
          throw new Error('blocked by policy')
        }),
        ready: Promise.resolve({ active: null }),
      },
    })
    await expect(registerFieldCache('crew')).resolves.toBeUndefined()
  })
})

describe('announceViewer', () => {
  it('sends the role to an already-registered worker without re-registering', async () => {
    const { messages, serviceWorker } = installServiceWorker()

    await announceViewer('office')

    expect(serviceWorker.register).not.toHaveBeenCalled()
    // The office announcement is the one that makes the worker purge the previous crew's route.
    expect(messages).toEqual([{ type: 'turfops:viewer', role: 'office' }])
  })

  it('is a no-op when there is no active worker', async () => {
    installServiceWorker({ active: false })
    await expect(announceViewer('crew')).resolves.toBeUndefined()
  })
})

describe('purgeFieldCache', () => {
  it('messages the worker and deletes the data caches directly', async () => {
    const { messages } = installServiceWorker()
    installCacheStorage([
      'turfops-route-v1',
      'turfops-meta-v1',
      'turfops-shell-v1',
      'unrelated-cache',
    ])

    await purgeFieldCache()

    expect(messages).toEqual([{ type: 'turfops:purge' }])

    // THE SHELL SURVIVES ON PURPOSE: hashed JS and CSS with no viewer in it. Discarding it would
    // mean the next crew to sign in on this tablet cannot boot offline until they have had signal,
    // for no privacy gain. Anything not ours is untouched.
    expect(deletedCaches).toEqual(['turfops-route-v1', 'turfops-meta-v1'])
  })

  it('still deletes the caches when the worker is dead — the message alone is not enough', async () => {
    // A worker that was never activated, or was unregistered, leaves its caches on disk. If the
    // purge depended only on postMessage, a signed-out shared tablet would keep a readable route.
    installServiceWorker({ active: false })
    installCacheStorage(['turfops-route-v1'])

    await purgeFieldCache()

    expect(deletedCaches).toEqual(['turfops-route-v1'])
  })

  it('does not throw when CacheStorage is unavailable', async () => {
    installServiceWorker()
    vi.stubGlobal('caches', undefined)
    await expect(purgeFieldCache()).resolves.toBeUndefined()
  })
})

describe('announcePinnedArticles (Slice 3)', () => {
  it('sends the slugs the crew may keep for a dead zone', async () => {
    const { messages } = installServiceWorker()
    installCacheStorage([])

    await announcePinnedArticles(['shop-lockdown', 'string-the-weed-eater'])

    expect(messages).toEqual([
      { type: 'turfops:pinned', slugs: ['shop-lockdown', 'string-the-weed-eater'] },
    ])
  })

  it('sends an empty list rather than skipping the message', async () => {
    // AN EMPTY LIST IS A REAL INSTRUCTION, not the absence of one: it tells the worker to prune
    // everything it is holding. Skipping the message when nothing is pinned would leave a previously
    // pinned article cached forever — and an article is often unpinned precisely because it is wrong.
    const { messages } = installServiceWorker()
    installCacheStorage([])

    await announcePinnedArticles([])

    expect(messages).toEqual([{ type: 'turfops:pinned', slugs: [] }])
  })

  it('copies the array, so the worker cannot be handed a live reference', async () => {
    // `postMessage` structured-clones in a real browser, but the test double does not — and neither
    // would a same-realm mock in any future test. Sending a copy means a caller mutating its own array
    // afterwards cannot retroactively change what was announced.
    const { messages } = installServiceWorker()
    installCacheStorage([])
    const slugs = ['a']

    await announcePinnedArticles(slugs)
    slugs.push('b')

    expect(messages[0]?.slugs).toEqual(['a'])
  })

  it('does nothing on a browser without service workers', async () => {
    // FAIL CLOSED, and here that means "nothing is pinned" rather than a thrown error taking the crew
    // screen down. A tablet in private mode must still run the app.
    vi.stubGlobal('navigator', {})
    await expect(announcePinnedArticles(['shop-lockdown'])).resolves.toBeUndefined()
  })

  it('does nothing when there is no active worker to receive it', async () => {
    const { messages } = installServiceWorker({ active: false })
    installCacheStorage([])

    await announcePinnedArticles(['shop-lockdown'])

    expect(messages).toEqual([])
  })
})
