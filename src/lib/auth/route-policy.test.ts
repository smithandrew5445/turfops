import { describe, expect, it } from 'vitest'
import { ROLE_HOME, isPublicPath, redirectTargetFor, routeAccessFor } from './route-policy'

// Route policy is UX and defence-in-depth, not the boundary — pages and Actions authorize
// independently. These tests exist so the redirect matrix is not accidentally inverted.

describe('isPublicPath', () => {
  const publicPaths = ['/sign-in', '/sign-out', '/api/auth/callback', '/calculator', '/calculator/mulch']
  for (const path of publicPaths) {
    it(`treats ${path} as public`, () => {
      expect(isPublicPath(path)).toBe(true)
    })
  }

  // Deliberately includes routes that do not exist yet: the policy default-denies by shape,
  // so adding a screen later cannot accidentally expose it to crew.
  const privatePaths = ['/', '/today', '/customers', '/api/cron/weather']
  for (const path of privatePaths) {
    it(`treats ${path} as NOT public`, () => {
      expect(isPublicPath(path)).toBe(false)
    })
  }

  it('does not treat a lookalike prefix as public', () => {
    // '/sign-in-as-admin' must not inherit '/sign-in''s public status.
    expect(isPublicPath('/sign-in-as-admin')).toBe(false)
    expect(isPublicPath('/calculatorX')).toBe(false)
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
    expect(routeAccessFor('crew', '/')).toBe('redirect')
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
    // Every redirect target must be a route that EXISTS, or a redirect delivers a 404.
    expect(redirectTargetFor('office')).toBe('/today')
    expect(redirectTargetFor('crew')).toBe('/today')
    expect(redirectTargetFor('customer')).toBe('/sign-in')
  })

  it('never sends a role somewhere it would be redirected away from again', () => {
    for (const role of ['office', 'crew'] as const) {
      expect(routeAccessFor(role, ROLE_HOME[role])).toBe('allow')
    }
  })
})
