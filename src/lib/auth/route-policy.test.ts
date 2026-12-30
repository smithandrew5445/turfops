import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PUBLIC_PAGES } from '@/config/site'
import { ROLES } from './roles'
import { ROLE_HOME, isPublicPath, redirectTargetFor, routeAccessFor } from './route-policy'

// Route policy is UX and defence-in-depth, not the boundary — pages and Actions authorize
// independently. These tests exist so the redirect matrix is not accidentally inverted.

describe('isPublicPath', () => {
  const publicPaths = [
    '/sign-in',
    '/sign-out',
    '/api/auth/callback',
    '/calculator',
    '/calculator/mulch',
    // The landing page. Public since TURF-024 — it is written for a hiring manager with no
    // account, and while it was private the redirect sent that visitor to /sign-in.
    '/',
    // TURF-074: the pages beside it, and the files a crawler, a browser installing the app, or a
    // link-preview bot fetches with no cookie.
    '/faq',
    '/privacy',
    '/terms',
    '/robots.txt',
    '/sitemap.xml',
    '/manifest.webmanifest',
    '/opengraph-image',
  ]
  for (const path of publicPaths) {
    it(`treats ${path} as public`, () => {
      expect(isPublicPath(path)).toBe(true)
    })
  }

  // Deliberately includes routes that do not exist yet: the policy default-denies by shape,
  // so adding a screen later cannot accidentally expose it to crew.
  //
  // '/api/cron/weather' USED TO BE ON THIS LIST and was correct until TURF-036 added a real cron
  // handler. A scheduler carries no session cookie, so default-denying the prefix redirected it to
  // /sign-in — a 307 that would have made the job silently never run while looking configured.
  // Cron handlers authorize themselves on a shared secret instead; see the comment on
  // PUBLIC_PREFIXES for why "public" here means "unshaped by the proxy", not "unauthenticated".
  // '/faq/anything' and '/privacy-export' pin that the TURF-074 additions are EXACT matches: a
  // prefix match on a short public word is how an office route named after it would go public.
  const privatePaths = ['/today', '/customers', '/faq/anything', '/privacy-export']
  for (const path of privatePaths) {
    it(`treats ${path} as NOT public`, () => {
      expect(isPublicPath(path)).toBe(false)
    })
  }

  // A CRON HANDLER MUST REACH ITS OWN ROUTE, and nothing else in this file would have caught it.
  //
  // The failure was measured live, not imagined: POST /api/cron/reset-demo with no cookie returned
  // 307 to /sign-in?next=%2Fapi%2Fcron%2Freset-demo. A scheduler follows that redirect, gets an
  // HTML sign-in page, and reports success — so the reset silently never runs while the deployment
  // looks correctly configured. That is the worst shape of failure available here, because the
  // thing it protects (a demo accumulating a stranger's writes) degrades invisibly.
  //
  // These handlers are NOT unauthenticated. Each compares a shared secret in constant time and
  // rejects before opening a database connection. This assertion says only that the PROXY does not
  // stand in front of them.
  it('lets an unauthenticated scheduler reach a cron handler', () => {
    expect(isPublicPath('/api/cron/reset-demo')).toBe(true)
    // Not yet built, but the weather poll is the other planned cron job (CLAUDE.md § cost rules:
    // weather is polled on a schedule and cached, never per page load).
    expect(isPublicPath('/api/cron/weather')).toBe(true)
    for (const role of ['office', 'crew', 'customer'] as const) {
      expect(routeAccessFor(role, '/api/cron/reset-demo')).toBe('allow')
    }
  })

  // THE SAME PROBLEM, FOR THE MIGRATE ENDPOINT. An operator running `/api/admin/migrate` with a
  // bearer token has no session cookie either, so without the prefix the proxy would 307 it to
  // /sign-in and the migration would silently never run while the deploy log looked clean.
  //
  // That is precisely the failure the endpoint exists to end — migration 0009 sat unapplied on the
  // deployed database for four days — so shipping it behind a redirect would be a perfect circle.
  it('lets an unauthenticated operator reach the migrate handler', () => {
    expect(isPublicPath('/api/admin/migrate')).toBe(true)
    for (const role of ['office', 'crew', 'customer'] as const) {
      expect(routeAccessFor(role, '/api/admin/migrate')).toBe('allow')
    }
  })

  it('lets the QuickBooks Web Connector in, and nothing under or beside it', () => {
    expect(isPublicPath('/api/quickbooks')).toBe(true)
    for (const path of ['/api/quickbooks/x', '/api/quickbooks-export', '/settings/quickbooks/connection-file']) {
      expect(isPublicPath(path)).toBe(false)
      expect(routeAccessFor('crew', path)).not.toBe('allow')
    }
  })

  it('lets a customer open their quote without signing in, but not the page it is written on', () => {
    expect(isPublicPath('/q/some-token')).toBe(true)
    expect(isPublicPath('/quotes')).toBe(false)
    expect(isPublicPath('/leads/1/quote')).toBe(false)
  })

  it('does not treat a lookalike prefix as public', () => {
    // '/sign-in-as-admin' must not inherit '/sign-in''s public status.
    expect(isPublicPath('/sign-in-as-admin')).toBe(false)
    expect(isPublicPath('/calculatorX')).toBe(false)
    // '/api/cron' is the newest prefix and so the least battle-tested. A route named to look like
    // it must not inherit its exemption — the prefix match requires an exact segment boundary.
    expect(isPublicPath('/api/cronjobs')).toBe(false)
    expect(isPublicPath('/api/cron-admin')).toBe(false)
    // '/api/admin' is newer still, and the stakes of a lookalike are higher: the real endpoint runs
    // DDL. A route that merely LOOKS like it must not inherit the proxy exemption.
    expect(isPublicPath('/api/administration')).toBe(false)
    expect(isPublicPath('/api/admins')).toBe(false)
    expect(isPublicPath('/api/admin-tools')).toBe(false)
  })

  // THE REGRESSION THAT MAKING '/' PUBLIC COULD CAUSE, pinned explicitly.
  //
  // '/' is matched exactly, never as a prefix. If it were ever moved into PUBLIC_PREFIXES, the
  // `pathname === p` arm would still pass every assertion above while every office screen below
  // silently became public — crew and anonymous visitors would reach the customer list and its
  // pricing. This is the test that fails instead.
  it('does not make the whole app public by matching / as a prefix', () => {
    const mustStayPrivate = [
      // The office home. It carries today's revenue and the uninvoiced total, so of everything in
      // this list it is the costliest to make public by accident.
      '/board',
      '/customers',
      '/customers/c1',
      '/properties',
      '/invoices',
      '/reports',
      '/settings',
      '/today',
      // '/api/cron/weather' was here and has moved to the cron test above — it is now public to
      // the PROXY and authorized by a shared secret in the handler. Kept as a comment rather than
      // deleted, because a reader checking that this list is exhaustive should see that the cron
      // prefix was considered and moved deliberately, not dropped.
      '/some-brand-new-screen',
    ]
    for (const path of mustStayPrivate) {
      expect(isPublicPath(path), `${path} must not be public`).toBe(false)
    }
  })
})

describe('routeAccessFor', () => {
  it('lets office anywhere in the app', () => {
    expect(routeAccessFor('office', '/dashboard')).toBe('allow')
    expect(routeAccessFor('office', '/customers')).toBe('allow')
    expect(routeAccessFor('office', '/invoices/123')).toBe('allow')
    // A working owner runs a route, so the field app is open to office too.
    // A working owner runs a route, so office may open the field app.
    expect(routeAccessFor('office', '/today')).toBe('allow')
  })

  it('lets crew into the field app', () => {
    // '/today' IS the field app. Asserting '/field' here previously locked in a path that
    // does not exist, so the suite certified crews being redirected off their own screen.
    expect(routeAccessFor('crew', '/today')).toBe('allow')
    expect(routeAccessFor('crew', '/today/visit/abc')).toBe('allow')
  })

  it('redirects crew away from every office screen', () => {
    const officeRoutes = [
      // '/board' is the office HOME as of TURF-023, which makes it the one office route a crew is
      // most likely to reach — an office user shares the URL, or a shared tablet has it in
      // history. It must redirect like every other office screen, and crew's own home must stay
      // '/today' (asserted in redirectTargetFor below).
      '/board',
      '/dashboard',
      '/customers',
      '/customers/c1',
      '/properties',
      '/invoices',
      '/quotes',
      '/reports',
      '/settings',
    ]
    for (const route of officeRoutes) {
      expect(routeAccessFor('crew', route)).toBe('redirect')
    }
  })

  it('default-denies an unrecognised route for crew rather than allowing it', () => {
    // Adding a screen must not expose it to crew by omission.
    expect(routeAccessFor('crew', '/some-brand-new-screen')).toBe('redirect')
  })

  it('lets any role reach the landing page', () => {
    // '/' is the public front door and carries no customer data, so a signed-in crew member who
    // taps it gets the page rather than a bounce. Previously asserted as 'redirect' here, which
    // was correct until TURF-024 made the page public.
    for (const role of ['office', 'crew', 'customer'] as const) {
      expect(routeAccessFor(role, '/')).toBe('allow')
    }
  })

  it('redirects the unbuilt customer role everywhere in the app', () => {
    expect(routeAccessFor('customer', '/today')).toBe('redirect')
    expect(routeAccessFor('customer', '/dashboard')).toBe('redirect')
  })

  it('allows public paths to any role', () => {
    expect(routeAccessFor('crew', '/sign-in')).toBe('allow')
    expect(routeAccessFor('customer', '/sign-in')).toBe('allow')
  })
})

describe('redirectTargetFor', () => {
  it('sends each role to its own home', () => {
    // Every redirect target must be a route that EXISTS, or a redirect delivers a 404. Office is
    // '/board' as of TURF-023 — src/app/(office)/board/page.tsx. It was '/today', the CREW screen,
    // only because no office landing page had been built.
    expect(redirectTargetFor('office')).toBe('/board')
    expect(redirectTargetFor('crew')).toBe('/today')
    expect(redirectTargetFor('customer')).toBe('/sign-in')
  })

  it('never sends a role somewhere it would be redirected away from again', () => {
    for (const role of ['office', 'crew'] as const) {
      expect(routeAccessFor(role, ROLE_HOME[role])).toBe('allow')
    }
  })

  // THE ASSERTION ABOVE PASSES TOO EASILY ON ITS OWN, which is the whole history of this map.
  //
  // `routeAccessFor` default-denies by SHAPE: any unrecognised in-app path is office-only, so it
  // returns 'allow' for office on '/board', on '/dashboard', and on '/completely-made-up' alike.
  // That is correct policy and useless as a check on ROLE_HOME — it is exactly why '/dashboard'
  // and '/field' both sat in this map passing every test while delivering a 404. "Allowed" and
  // "exists" are different claims and only one of them was ever being tested.
  //
  // So this reads the filesystem: a target must correspond to a real page.tsx under src/app/. It
  // is the only assertion in this file that touches disk, and it is worth the exception because
  // the failure it catches has now shipped twice.
  it('points every role home at a route that has a page on disk', () => {
    const appDir = path.join(import.meta.dirname, '..', '..', 'app')
    // Route groups — '(office)', '(field)', '(public)' — are not URL segments, so a target's path
    // can sit under any of them. Collecting the real routes is cheaper and more honest than
    // guessing which group a page lives in.
    const routes = new Set(collectRoutes(appDir))

    for (const role of ROLES) {
      const target = ROLE_HOME[role]
      expect(routes.has(target), `${role} home "${target}" has no page.tsx under src/app`).toBe(
        true,
      )
    }
  })
})

// THE SEO LIST AND THE ROUTE POLICY ARE KEPT SEPARATE ON PURPOSE, and this is what stops them
// drifting (TURF-074). A page in the sitemap that the proxy redirects would be a sitemap full of
// 307s to /sign-in; a page in the sitemap with no page.tsx would be a sitemap full of 404s. Both
// have the same shape as ROLE_HOME's history above, so both are checked against disk.
describe('PUBLIC_PAGES', () => {
  const appDir = path.join(import.meta.dirname, '..', '..', 'app')
  const routes = new Set(collectRoutes(appDir))

  for (const { path: pagePath } of PUBLIC_PAGES) {
    it(`${pagePath} is public in the route policy and has a page on disk`, () => {
      expect(isPublicPath(pagePath)).toBe(true)
      expect(routes.has(pagePath), `"${pagePath}" has no page.tsx under src/app`).toBe(true)
    })
  }
})

/** Every URL path under `dir` that has a `page.tsx`, with route groups stripped. */
function collectRoutes(dir: string, segments: readonly string[] = []): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === 'page.tsx') {
      found.push(segments.length === 0 ? '/' : `/${segments.join('/')}`)
      continue
    }
    if (!entry.isDirectory()) continue
    // '(group)' is organisational and contributes no URL segment; '@slot' and '_private' are not
    // routable at all. A '[param]' route is skipped because ROLE_HOME is a static path by
    // definition — a home that needed an id could not be a redirect target.
    const { name } = entry
    if (name.startsWith('_') || name.startsWith('@') || name.startsWith('[')) continue
    const nested = name.startsWith('(') && name.endsWith(')') ? segments : [...segments, name]
    found.push(...collectRoutes(path.join(dir, name), nested))
  }
  return found
}
