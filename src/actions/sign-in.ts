'use server'

import { parseSetCookieHeader, toCookieOptions } from 'better-auth/cookies/utils'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { auth } from '@/auth/better-auth'
import { requireAuthUrl } from '@/auth/config'
import { ROLE_HOME, isPublicPath, isRole } from '@/lib/auth'
import { type Result, err } from '@/lib/result'

import { SIGN_IN_ERROR_CODES, signInSchema } from './sign-in.schema'

// THE SIGN-IN ACTION (TURF-021).
//
// The only Action in the app that does NOT authorize first, because it is the thing that
// creates the authorization. Everything else in ADR-0002's order still applies: validate with
// Zod, act, return `Result` (ADR-0003 § 1). The guard that the rest of the app calls first is
// replaced here by the rate limiter, which is the control that matters on an unauthenticated
// endpoint.
//
// A SERVER ACTION RATHER THAN A CLIENT `fetch`, for ADR-0002's stated reason: an Action bound to
// a `<form action={...}>` submits through native browser form handling, so the owner tapping
// "Sign in" at 4am before the page's JavaScript has finished loading on a truck-stop connection
// still signs in. A `fetch`-based form does nothing on that tap. Sign-in is the worst possible
// screen to make JavaScript-dependent — it is the one screen a user cannot skip.
//
// It also cannot post the form DIRECTLY to /api/auth/sign-in/email, verified by running it: the
// handler answers a successful sign-in with `200 application/json` carrying the session token in
// the body, not a 303. A no-JS native form POST to that URL therefore navigates the browser to a
// page of raw JSON containing a live credential. That is both a broken screen and a token
// rendered on screen, which this ticket forbids outright.

/**
 * WHY THIS GOES THROUGH `auth.handler` AND NOT `auth.api.signInEmail`.
 *
 * The rate limiter is NOT part of the endpoint. It lives in `router.onRequest`
 * (node_modules/better-auth/dist/api/index.mjs:168 → `onRequestRateLimit`), and `router` is what
 * `auth.handler` invokes. `auth.api.signInEmail(...)` calls the endpoint function directly and
 * never passes through that router, so it would sign in with **no rate limiting at all** —
 * silently, with no error and nothing in the response to reveal it. `postgresRateLimitStorage`
 * would simply never be consulted.
 *
 * That is not a theoretical loss. docs/security-baseline.md § 3a treats the limiter as shipping
 * WITH the sign-in wiring rather than as a follow-up, precisely because the alternative is a
 * login the owner's own credentials can be stuffed against. Calling the ergonomic `auth.api`
 * helper here would have quietly deleted the control `conduit` had to write a custom storage
 * adapter to make work.
 *
 * So the Action constructs a real `Request` for the library's own route and hands it to
 * `auth.handler`. The cost is building a Request object; the benefit is that this Action is
 * subject to exactly the same limiter, origin check, hooks and cookie plumbing as the public
 * endpoint, with no second code path to keep in sync.
 *
 * `x-forwarded-for` is forwarded from the incoming request so the limiter keys per client IP
 * rather than lumping every attacker into one bucket. `getIP` reads that header by default and
 * falls back to 127.0.0.1 in development (@better-auth/core/dist/utils/ip.mjs § getIP).
 */
async function signInThroughHandler(input: {
  email: string
  password: string
}): Promise<Response> {
  const incoming = await headers()

  // Built from AUTH_URL, the same value the library computed its own basePath from. A mismatched
  // origin fails the library's originCheckMiddleware, and a hand-built absolute URL from the
  // request Host header would be attacker-controlled input deciding an origin check.
  const url = new URL('/api/auth/sign-in/email', requireAuthUrl())

  const forwardedFor = incoming.get('x-forwarded-for')

  return auth.handler(
    new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // Satisfies the library's Origin/Host comparison for a same-origin call. Next's own
        // Server Action origin check has already run before this line — it is the framework's
        // CSRF control (src/auth/config.ts § sameSite), and this header does not weaken it.
        origin: url.origin,
        ...(forwardedFor === null ? {} : { 'x-forwarded-for': forwardedFor }),
      },
      body: JSON.stringify(input),
    }),
  )
}

// SIGN_IN_ERROR_CODES lives in ./sign-in.schema.ts, not here, and that is a HARD Next.js
// constraint rather than a filing preference: a `'use server'` module may export only async
// functions. Exporting the const object from this file fails at request time with `A "use server"
// file can only export async functions, found object` — found by running it, not by reading.

// ONE MESSAGE FOR EVERY CREDENTIAL FAILURE. `conduit` verified that the API returns a
// byte-identical body for a wrong password and for an unknown email
// (`{"message":"Invalid email or password",...}`), which is what stops the endpoint being an
// account oracle. Branching on it here to say "no account with that email" would undo that work
// from the UI side, so this Action never inspects WHICH credential failure occurred.
const GENERIC_FAILURE = 'That email and password don’t match an account.'

// Plain language, not a status code. An owner locked out at 4am during a snow event needs to
// know the lockout is temporary and roughly how long — "429" tells them the app is broken.
const RATE_LIMITED_FAILURE =
  'Too many sign-in attempts. Wait a few seconds and try again — this clears on its own.'

/**
 * `next` is echoed back by src/proxy.ts as an in-app PATH, never a URL. It is still untrusted
 * input, so it is re-validated here rather than trusted because the proxy wrote it: an
 * attacker links straight to `/sign-in?next=...` without the proxy ever running.
 *
 * Rejected: anything not starting with a single `/` (absolute URLs, `//evil.example` which a
 * browser reads as protocol-relative, and backslash variants some parsers normalise to `/`),
 * and any public path — bouncing back to `/sign-in` after signing in is a loop.
 */
function safeRedirectTarget(next: unknown, fallback: string): string {
  if (typeof next !== 'string' || next.length === 0) return fallback
  if (!next.startsWith('/')) return fallback
  if (next.startsWith('//') || next.startsWith('/\\')) return fallback
  if (isPublicPath(next)) return fallback
  return next
}

/**
 * The form's state between attempts.
 *
 * Deliberately NOT the API's response body: that body contains the raw session `token`, verified
 * by running it. Returning it would put a live credential in the RSC payload of the page — the
 * one thing this ticket forbids outright. Nothing about the account crosses back to the client
 * except a reason the attempt failed and the email the user already typed.
 *
 * On success this Action redirects and never returns, so there is no success shape to model.
 */
export type SignInState = {
  /** Absent on the first render. Present, and never `ok`, after a failed attempt. */
  result?: Result<never>
  /** Re-rendered into the field so a failed attempt never clears what the user typed. */
  email?: string
  /** Seconds to wait, from `X-Retry-After`. Only ever set alongside the rate-limited code. */
  retryAfterSeconds?: number
}

function rejected(
  email: string,
  code: string,
  message: string,
  retryAfterSeconds?: number,
): SignInState {
  return {
    result: err({ code, message }),
    email,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  }
}

/**
 * The form's Action. Returns state on failure and REDIRECTS on success, so the browser lands on
 * the role's home with the session cookie already set.
 *
 * Signature is `(previous, formData)` for React 19's `useActionState`, which is what gives the
 * page a pending state and an error region without the form becoming JavaScript-dependent.
 */
export async function signIn(_previous: SignInState, formData: FormData): Promise<SignInState> {
  const submittedEmail = formData.get('email')
  const rawEmail = typeof submittedEmail === 'string' ? submittedEmail : ''

  const parsed = signInSchema.safeParse({
    email: rawEmail,
    password: formData.get('password'),
  })

  if (!parsed.success) {
    // Field-level messages, because "enter your email" is about the FORM and reveals nothing
    // about any account. The first issue per field is enough; a list of five rules on a login
    // box is noise a gloved user scrolls past.
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const field = issue.path[0]
      if (typeof field === 'string' && !(field in fieldErrors)) fieldErrors[field] = issue.message
    }

    return rejected(
      rawEmail,
      SIGN_IN_ERROR_CODES.failed,
      fieldErrors.email ?? fieldErrors.password ?? GENERIC_FAILURE,
    )
  }

  const response = await signInThroughHandler(parsed.data)

  if (response.status === 429) {
    // `X-Retry-After`, NOT the standard `Retry-After` — the library sends its own header name
    // (better-auth/dist/api/rate-limiter/index.mjs § rateLimitResponse, verified by running it:
    // `x-retry-after: 10`). Reading the standard name here would find nothing and the form would
    // have no wait time to show.
    const header = response.headers.get('X-Retry-After')
    const seconds = header === null ? Number.NaN : Number.parseInt(header, 10)

    return rejected(
      parsed.data.email,
      SIGN_IN_ERROR_CODES.rateLimited,
      RATE_LIMITED_FAILURE,
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    )
  }

  if (!response.ok) {
    // Every non-429 failure collapses to one message. The response body is deliberately NOT
    // read, logged, or forwarded: it is the library's own text, and treating it as a template
    // is how a future library version starts distinguishing "unknown email" for us.
    return rejected(parsed.data.email, SIGN_IN_ERROR_CODES.failed, GENERIC_FAILURE)
  }

  /**
   * THE COOKIE MUST BE FLUSHED HERE, EXPLICITLY. This was found by execution, not by reading, and
   * it is the one non-obvious mechanism in this file.
   *
   * `nextCookies()` is supposed to do this — it is last in the plugin list for exactly that
   * reason. Its `after` hook reads `ctx.context.responseHeaders` and copies each Set-Cookie into
   * Next's `cookies()` store (better-auth/dist/integrations/next-js.mjs). But that hook fires
   * inside the library's ENDPOINT pipeline, and we are calling `auth.handler`, which runs the
   * endpoint and then serialises the result into a `Response`. Measured: the returned Response
   * carries a correct `set-cookie: turfops_session=…; Max-Age=2592000; Path=/; HttpOnly;
   * SameSite=Lax`, while `(await cookies()).getAll()` is `[]`. So the sign-in succeeded, a
   * `sessions` row was written, and the browser was never given the cookie — a 200 that signs
   * nobody in, with no error anywhere to explain it.
   *
   * Copying the header across is the fix, using the library's OWN parser rather than a hand-rolled
   * `split(';')`: `parseSetCookieHeader` handles the multi-cookie case and `toCookieOptions` maps
   * attributes onto the shape Next's store expects. Reimplementing that parsing is how `Max-Age`
   * or `HttpOnly` silently goes missing on the app's only credential.
   */
  const setCookie = response.headers.get('set-cookie')

  // No Set-Cookie on a 200 is not a signed-in user. Failing here rather than redirecting is what
  // stops the "success that lands on a denied screen" loop the bug above produced.
  if (setCookie === null) {
    return rejected(parsed.data.email, SIGN_IN_ERROR_CODES.failed, GENERIC_FAILURE)
  }

  const issued = parseSetCookieHeader(setCookie)

  const cookieStore = await cookies()
  for (const [name, attributes] of issued) {
    if (!name) continue
    cookieStore.set(name, attributes.value, toCookieOptions(attributes))
  }

  // The response body is discarded WITHOUT being read. It carries the raw session token, and the
  // only safe thing to do with a credential we do not need is never to touch it.

  /**
   * THE ROLE IS READ BACK FROM THE SESSION, not taken from the response.
   *
   * It cannot go through `getCurrentSession()` here, and that is worth stating because it is the
   * obvious thing to reach for. That guard resolves the session from the INCOMING request headers
   * (src/auth/better-auth-session-provider.ts → `auth.api.getSession({ headers: await headers() })`),
   * and this request arrived with no session cookie — the cookie was minted milliseconds ago and
   * exists only in the response we just read. It returns null every time, which is precisely the
   * second half of the bug above.
   *
   * So the freshly-set cookie is handed to the library explicitly. This is still a real
   * server-side resolution against the `sessions` row — the role comes from the database via the
   * same `getSession` the guards use, not from the client and not from the sign-in response body.
   * The NEXT request needs none of this: it carries the cookie, and `getCurrentSession()` works
   * normally.
   */
  // Rebuilt from the parsed map rather than by regexing the raw Set-Cookie, so the value stays
  // exactly what the library issued (it is percent-encoded and carries the HMAC signature).
  const cookieHeader = Array.from(issued)
    .filter(([name]) => Boolean(name))
    .map(([name, attributes]) => `${name}=${attributes.value}`)
    .join('; ')

  const resolved = await auth.api.getSession({ headers: new Headers({ cookie: cookieHeader }) })

  // `role` is one of our `additionalFields`, so the library types it as unknown. Validated, never
  // asserted with `as` (docs/standards.md § TypeScript), and a role we do not recognise denies
  // rather than defaulting — there is no safe default role.
  const role = resolved?.session?.role
  if (!isRole(role)) {
    return rejected(parsed.data.email, SIGN_IN_ERROR_CODES.failed, GENERIC_FAILURE)
  }

  // ROLE_HOME, never a hardcoded path (src/lib/auth/route-policy.ts). Both roles land on /today
  // today and that is deliberate — there is no office landing page yet, and the map is the one
  // place that records the compromise (TODO(TURF-023) there).
  const target = safeRedirectTarget(formData.get('next'), ROLE_HOME[role])

  // `redirect` throws a control-flow signal, so nothing after it runs. Outside the try/catch on
  // purpose: catching it would turn a successful sign-in into a silent no-op.
  redirect(target)
}
