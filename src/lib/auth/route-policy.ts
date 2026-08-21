import { type Role, can } from './roles'

// Which roles may reach which route group. This is UX and defence-in-depth, NOT the
// security boundary: a redirect only shapes navigation, and every page still authorizes its
// own reads while every Server Action authorizes its own writes (ADR-0002). Pure and
// synchronous so it is testable without a request.

export type RouteAccess = 'allow' | 'redirect' | 'deny'

// Route groups match src/app/: (office), (field), (public).
const PUBLIC_PREFIXES = ['/sign-in', '/sign-out', '/api/auth', '/calculator'] as const

// The landing page each role should be sent to when it lands somewhere it may not be.
export const ROLE_HOME: Readonly<Record<Role, string>> = {
  office: '/dashboard',
  crew: '/field',
  // Deferred; the guards reject the role, so this exists only so the map is total.
  customer: '/sign-in',
}

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

// The field app is the crew's home, and office users may also open it (a working owner runs
// a route). Everything else in the app is office-only, because the office surface is built
// around pricing, revenue, and the full customer list — exactly what crew must not read.
export function routeAccessFor(role: Role, pathname: string): RouteAccess {
  if (isPublicPath(pathname)) return 'allow'

  if (pathname === '/field' || pathname.startsWith('/field/')) {
    return can(role, 'visit:read:assigned_today') ? 'allow' : 'redirect'
  }

  // Default-deny by shape: an unrecognised in-app route is treated as office-only rather
  // than public, so adding a screen cannot accidentally expose it to crew.
  return can(role, 'visit:read:all') ? 'allow' : 'redirect'
}

export function redirectTargetFor(role: Role): string {
  return ROLE_HOME[role]
}
