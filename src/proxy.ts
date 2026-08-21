import { type NextRequest, NextResponse } from 'next/server'
import { IS_AUTH_WIRED, SESSION_COOKIE_NAME } from '@/auth/config'
import { isPublicPath } from '@/lib/auth'

// NAVIGATION SHAPING, NOT AUTHORIZATION.
//
// This proxy — Next 16's replacement for the deprecated middleware.ts convention — runs on
// the edge with no database, so it can see only that a session cookie is PRESENT, not that
// it is valid, unexpired, or which role it carries. Treating that as a
// security boundary is the classic Next.js mistake: an attacker sets any cookie value and
// sails past. Real enforcement is per-page (requirePermission in the Server Component) and
// per-Action (ADR-0002). This exists so a signed-out user gets a sign-in page instead of an
// error boundary, and so crew never sees an office URL half-render before failing.
//
// Role-based redirects deliberately live in the layouts (src/app/(office)/layout.tsx and
// (field)/layout.tsx) via requireRole(), because only there can the real role be read.
export default function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl

  // Inert until a sign-in page exists — otherwise every request redirects to a 404. Safe
  // because the guards deny independently of this file.
  if (!IS_AUTH_WIRED) return NextResponse.next()

  if (isPublicPath(pathname)) return NextResponse.next()

  const hasSessionCookie = request.cookies.has(SESSION_COOKIE_NAME)
  if (!hasSessionCookie) {
    const signIn = new URL('/sign-in', request.url)
    // Only a same-origin, in-app path is echoed back, and it is passed as a path rather
    // than a URL so a crafted ?next=https://evil.example cannot turn the sign-in page into
    // an open redirect.
    signIn.searchParams.set('next', pathname)
    return NextResponse.redirect(signIn)
  }

  return NextResponse.next()
}

export const config = {
  // Static assets and the favicon never need a session check.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)'],
}
