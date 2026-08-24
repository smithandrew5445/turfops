import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import { INFO_PATH_PREFIX, ROUTE_CACHE_NAME } from './field-cache'

// THE SERVICE WORKER'S CACHING POLICY, EXERCISED AGAINST THE REAL FILE (Slice 3, TURF-027).
//
// WHY THIS EXISTS AT ALL. `public/sw.js` is the one file in this project where a mistake is BOTH
// invisible and durable: it writes to a persistence layer on a device we do not control, and the
// wrong entry survives a deploy. Its header note says the caching policy IS business logic and is the
// reason the worker is hand-written rather than generated — and until now that logic had no test.
// `field-cache.test.ts` covers the page's side of the contract; nothing covered the side that decides.
//
// HOW IT IS TESTED. The file is evaluated in a sandbox with a fake `self`, `caches` and `fetch`, so
// the ACTUAL shipped source is under test rather than a copy of its rules. That matters more than the
// usual argument for testing real code: a duplicated allowlist in a test would agree with itself
// forever while the worker drifted, which is exactly the failure mode the single-literal allowlist
// exists to prevent.
//
// WHAT IT DELIBERATELY DOES NOT COVER: the real `install`/`activate` lifecycle, an actual navigation,
// and eviction under storage pressure. Those need a browser, and `e2e/offline-queue.spec.ts` drives
// the real worker through a real offline reload. This file covers the decisions — which URL may be
// stored, under which key, for which viewer — because those are the ones with a privacy consequence
// and they are unreachable from a Playwright assertion without contriving a leak to look for.

const SOURCE = readFileSync(join(process.cwd(), 'public', 'sw.js'), 'utf8')

type Listener = (event: unknown) => void

/** A CacheStorage double that records what was stored, keyed by cache name. */
function makeCaches() {
  const stores = new Map<string, Map<string, string>>()

  function open(name: string) {
    let store = stores.get(name)
    if (store === undefined) {
      store = new Map()
      stores.set(name, store)
    }
    const bound = store
    return Promise.resolve({
      match: async (key: string | { url: string }) => {
        const path = typeof key === 'string' ? key : new URL(key.url).pathname
        const hit = bound.get(path)
        return hit === undefined ? undefined : { text: async () => hit, cached: true }
      },
      put: async (key: string | { url: string }, response: { body?: string }) => {
        const path = typeof key === 'string' ? key : new URL(key.url).pathname
        bound.set(path, response.body ?? '')
      },
      delete: async (key: string | { url: string }) => {
        const path = typeof key === 'string' ? key : new URL(key.url).pathname
        return bound.delete(path)
      },
      keys: async () => [...bound.keys()].map((path) => ({ url: `https://app.test${path}` })),
    })
  }

  return {
    api: {
      open,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    stores,
  }
}

type Harness = {
  listeners: Map<string, Listener[]>
  caches: ReturnType<typeof makeCaches>
  /** Deliver a message to the worker and wait for whatever it passed to `waitUntil`. */
  send(data: unknown): Promise<void>
  /** Drive a document navigation. `online` false makes `fetch` reject, as a dead zone does. */
  navigate(path: string, options?: { online?: boolean }): Promise<{ cached?: boolean }>
  /** What ended up in the route cache. */
  routeEntries(): string[]
}

function loadWorker(): Harness {
  const listeners = new Map<string, Listener[]>()
  const cacheStorage = makeCaches()

  const self = {
    addEventListener(type: string, listener: Listener) {
      const bucket = listeners.get(type)
      if (bucket === undefined) listeners.set(type, [listener])
      else bucket.push(listener)
    },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    location: { origin: 'https://app.test' },
    registration: {},
  }

  // A response the worker considers cacheable: ok and same-origin (`type === 'basic'`).
  const okResponse = (path: string) => ({
    ok: true,
    type: 'basic',
    body: `<html>${path}</html>`,
    clone() {
      return { body: `<html>${path}</html>` }
    },
  })

  let online = true

  const sandbox = {
    self,
    caches: cacheStorage.api,
    Response: class {
      body: string
      constructor(body: string) {
        this.body = body
      }
      async text() {
        return this.body
      }
    },
    URL,
    JSON,
    Set,
    Promise,
    Array,
    Object,
    console,
    fetch: async (request: { url: string }) => {
      if (!online) throw new Error('ERR_INTERNET_DISCONNECTED')
      return okResponse(new URL(request.url).pathname)
    },
  }

  // `new Function` rather than node:vm — the worker source is plain script code with no imports, and
  // this keeps the sandbox an ordinary object whose shape is visible right here.
  const keys = Object.keys(sandbox)
  const values = keys.map((key) => (sandbox as Record<string, unknown>)[key])
  new Function(...keys, SOURCE)(...values)

  async function dispatch(type: string, event: Record<string, unknown>): Promise<void> {
    const pending: Promise<unknown>[] = []
    const withWaitUntil = {
      ...event,
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      respondWith: (promise: Promise<unknown>) => pending.push(promise),
    }
    for (const listener of listeners.get(type) ?? []) listener(withWaitUntil)
    await Promise.all(pending)
  }

  return {
    listeners,
    caches: cacheStorage,
    async send(data: unknown) {
      await dispatch('message', { data })
    },
    async navigate(path: string, options: { online?: boolean } = {}) {
      online = options.online !== false
      const request = {
        url: `https://app.test${path}`,
        method: 'GET',
        mode: 'navigate',
        destination: 'document',
        headers: { has: () => false },
      }
      let result: { cached?: boolean } = {}
      const pending: Promise<unknown>[] = []
      for (const listener of listeners.get('fetch') ?? []) {
        listener({
          request,
          respondWith: (promise: Promise<{ cached?: boolean }>) => {
            pending.push(promise.then((response) => (result = response ?? {})))
          },
        })
      }
      await Promise.all(pending)
      online = true
      return result
    },
    routeEntries() {
      const route = [...cacheStorage.stores.entries()].find(([name]) => name.startsWith('turfops-route-'))
      return route === undefined ? [] : [...route[1].keys()].sort()
    },
  }
}

let worker: Harness

beforeEach(() => {
  worker = loadWorker()
})

/** The two announcements a crew tablet makes on every field render, in the order the page sends them. */
async function announceCrew(slugs: readonly string[]): Promise<void> {
  await worker.send({ type: 'turfops:viewer', role: 'crew' })
  await worker.send({ type: 'turfops:pinned', slugs })
}

describe('the route document', () => {
  it('is cached for a crew viewer', async () => {
    await announceCrew([])
    await worker.navigate('/today')

    expect(worker.routeEntries()).toEqual(['/today'])
  })

  it('is NOT cached before the worker has been told who is signed in', async () => {
    // FAIL CLOSED. An un-announced worker treats the viewer as unknown, and unknown is not crew.
    await worker.navigate('/today')

    expect(worker.routeEntries()).toEqual([])
  })

  it('is NOT cached for an office viewer', async () => {
    // The office screens hold the money. A working owner reaches /today legitimately, and that session
    // must still not put a caching layer's worth of data on a tablet.
    await worker.send({ type: 'turfops:viewer', role: 'office' })
    await worker.navigate('/today')

    expect(worker.routeEntries()).toEqual([])
  })

  it('is served from the cache when the network is gone', async () => {
    await announceCrew([])
    await worker.navigate('/today')

    const response = await worker.navigate('/today', { online: false })

    expect(response.cached).toBe(true)
  })

  it('stores a query-string variant under the bare path, so the offline fallback finds it', async () => {
    // `/today?date=…` must not create a second entry the offline lookup then misses — that is the
    // "provably cached, functionally useless" failure, and it would only appear offline.
    await announceCrew([])
    await worker.navigate('/today?date=2026-08-24')

    expect(worker.routeEntries()).toEqual(['/today'])
  })
})

describe('office documents are never cached, whatever the viewer marker says', () => {
  it.each(['/board', '/properties/abc', '/customers/abc', '/equipment', '/info'])(
    '%s is network-only',
    async (path) => {
      // The allowlist is literals, so a route added next month is excluded BY DEFAULT rather than by
      // someone remembering to exclude it. Asserted with a crew marker set, which is the strongest
      // form of the claim: even the viewer we do cache for cannot pull an office page onto the disk.
      await announceCrew([])
      await worker.navigate(path)

      expect(worker.routeEntries()).toEqual([])
    },
  )
})

describe('pinned binder articles (Slice 3)', () => {
  it('caches the binder INDEX, without which the articles are unreachable offline', async () => {
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today/info')

    expect(worker.routeEntries()).toEqual(['/today/info'])
  })

  it('caches an article the app named as pinned', async () => {
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today/info/shop-lockdown')

    expect(worker.routeEntries()).toEqual(['/today/info/shop-lockdown'])
  })

  it('does NOT cache an article that was never pinned', async () => {
    // THE ALLOWLIST DECIDES, NOT THE PREFIX. A `/today/info/*` pattern would have matched this — and
    // matched an office-audience draft about pricing just as happily.
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today/info/pricing-changes-2026')

    expect(worker.routeEntries()).toEqual([])
  })

  it('does not cache a pinned article for an office viewer', async () => {
    await worker.send({ type: 'turfops:viewer', role: 'office' })
    await worker.send({ type: 'turfops:pinned', slugs: ['shop-lockdown'] })
    await worker.navigate('/today/info/shop-lockdown')

    expect(worker.routeEntries()).toEqual([])
  })

  it('ignores a pinned list that arrives without a crew viewer', async () => {
    // The worker re-checks the role rather than trusting the message. A page may not name a cacheable
    // path, and it may not confer cacheability on one either.
    await worker.send({ type: 'turfops:pinned', slugs: ['shop-lockdown'] })
    await worker.send({ type: 'turfops:viewer', role: 'crew' })
    await worker.navigate('/today/info/shop-lockdown')

    expect(worker.routeEntries()).toEqual([])
  })

  it('DROPS a cached article once it is unpinned', async () => {
    // NOT HOUSEKEEPING. An article is often unpinned because it is WRONG — a superseded lockout
    // procedure, a torque spec that changed. Continuing to serve it from disk means the tablet is
    // handing out instructions the shop has retracted, which is the same hazard as a stale route.
    await announceCrew(['shop-lockdown', 'weed-eater'])
    await worker.navigate('/today/info/shop-lockdown')
    await worker.navigate('/today/info/weed-eater')
    expect(worker.routeEntries()).toEqual(['/today/info/shop-lockdown', '/today/info/weed-eater'])

    await worker.send({ type: 'turfops:pinned', slugs: ['weed-eater'] })

    expect(worker.routeEntries()).toEqual(['/today/info/weed-eater'])
  })

  it('an empty pinned list drops every article but keeps the route', async () => {
    // The route document is not a binder article and must survive an unpinning sweep — a crew whose
    // owner unpinned everything still needs to boot.
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today')
    await worker.navigate('/today/info/shop-lockdown')

    await worker.send({ type: 'turfops:pinned', slugs: [] })

    expect(worker.routeEntries()).toEqual(['/today'])
  })

  it('refuses a nested path that is not an article', async () => {
    // `/today/info/a/b` would otherwise be stored under a key whose slug contains a slash, matching
    // nothing the app ever announces — a cache entry that can never be read or pruned.
    await announceCrew(['a'])
    await worker.navigate('/today/info/a/b')

    expect(worker.routeEntries()).toEqual([])
  })

  it('serves a pinned article from the cache in a dead zone', async () => {
    // The whole point of the increment, and the one assertion that would fail if the read path and the
    // write path disagreed about the key.
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today/info/shop-lockdown')

    const response = await worker.navigate('/today/info/shop-lockdown', { online: false })

    expect(response.cached).toBe(true)
  })

  it('ignores a malformed slug list rather than throwing', async () => {
    // This crosses `postMessage`, so it is untrusted input in the same way a persisted draft is. A
    // throw here would break the announcement that also carries the viewer role.
    await worker.send({ type: 'turfops:viewer', role: 'crew' })
    await worker.send({ type: 'turfops:pinned', slugs: 'not-an-array' })
    await worker.navigate('/today/info/shop-lockdown')

    expect(worker.routeEntries()).toEqual([])
  })
})

describe('a viewer change purges what the previous viewer could read', () => {
  it('drops the route and the pinned articles when the tablet changes hands', async () => {
    // Crew A to crew B is also a viewer change: crew B must not open the app to crew A's route, because
    // they would work the wrong addresses.
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today')
    await worker.navigate('/today/info/shop-lockdown')
    expect(worker.routeEntries()).toHaveLength(2)

    await worker.send({ type: 'turfops:viewer', role: 'office' })

    expect(worker.routeEntries()).toEqual([])
  })

  it('the sign-out purge removes everything readable', async () => {
    await announceCrew(['shop-lockdown'])
    await worker.navigate('/today')
    await worker.navigate('/today/info/shop-lockdown')

    await worker.send({ type: 'turfops:purge' })

    expect(worker.routeEntries()).toEqual([])
  })
})

describe('the cache version', () => {
  it('is bumped past v1, because the policy in this file changed', () => {
    // The version is in every cache name, so `activate` deletes caches that are not in the current
    // set. WITHOUT A BUMP, a device already carrying v1 keeps its old entries and the corrected policy
    // is shadowed by the one it was meant to replace — a fix that silently does not ship.
    expect(SOURCE).toMatch(/const VERSION = 'v[2-9]\d*'/)
  })
})

describe('the constants the page duplicates (TURF-047)', () => {
  // WHY THIS BLOCK EXISTS. `readCachedInfoSlugs` in `src/offline/field-cache.ts` reads the worker's
  // route cache DIRECTLY from the page, so the badge on the binder index can state what is actually on
  // the device instead of what the office intended. To open that cache it needs its NAME, and a service
  // worker is a separate script with its own global scope — there is no module boundary to import
  // across, so the name is duplicated by necessity.
  //
  // A duplicated constant is only safe if something notices when it drifts. Nothing else would: a
  // version bump in `sw.js` alone would make `caches.open` create a fresh, empty cache, so every read
  // returns nothing, every badge says "Not saved yet", and the screen looks like a working feature with
  // an empty device. That is a lie in the safe direction, which is precisely why it would survive
  // review — the previous bug was the same shape pointing the other way.
  it('the route cache name in field-cache.ts matches the worker', () => {
    expect(SOURCE).toContain(`const ROUTE_CACHE = \`turfops-route-\${VERSION}\``)
    // Rebuilt from the source's own VERSION rather than hardcoded here, so this assertion follows a
    // legitimate bump instead of failing on one.
    const version = /const VERSION = '([^']+)'/.exec(SOURCE)?.[1]
    expect(version).toBeDefined()
    expect(ROUTE_CACHE_NAME).toBe(`turfops-route-${version}`)
  })

  it('the info path prefix in field-cache.ts matches the worker', () => {
    expect(SOURCE).toContain(`const INFO_PATH_PREFIX = '${INFO_PATH_PREFIX}'`)
  })

  it('the worker keys cached articles under exactly the paths the page will look for', async () => {
    // THE END-TO-END SHAPE OF THE DUPLICATION, not just the two literals. The worker stores an article
    // and the page's own parser has to recover the slug from what was stored — if either side changed
    // its path shape the badge would go permanently dark while both files still read correctly on their
    // own.
    await announceCrew(['shop-lockdown', 'salt-rates'])
    await worker.navigate('/today/info/shop-lockdown')
    await worker.navigate('/today/info/salt-rates')

    const stored = worker.routeEntries().filter((path) => path.startsWith(INFO_PATH_PREFIX))
    const recovered = stored.map((path) => path.slice(INFO_PATH_PREFIX.length))

    expect(recovered.sort()).toEqual(['salt-rates', 'shop-lockdown'])
  })
})
