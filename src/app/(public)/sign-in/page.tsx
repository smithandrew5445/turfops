import { redirect } from 'next/navigation'

import { demoAccountFor } from '@/components/public/demo-credentials'
import { SignInForm } from '@/components/public/sign-in-form'
import { brand } from '@/config/brand'
import { getCurrentSession } from '@/auth/guard'
import { ROLE_HOME, isEnabledRole } from '@/lib/auth'

// SIGN IN (TURF-021). The screen that was missing: the schema was sound, 670 tests passed, the
// seed put 10 visits on today's route, and the app rendered a locked door because there was no
// form to submit.
//
// A Server Component wrapping ONE client island. The page reads the session, decides the layout
// and renders the copy; only the form itself needs state (see sign-in-form.tsx for why).
//
// THIS IS A CREW TABLET SCREEN AS MUCH AS AN OFFICE ONE, and the constraint that shaped every
// choice below is 4am during a snow event, in gloves, in the dark. So: the field scheme from the
// (public) layout, 48px inputs and a 64px submit from the touch tokens, 18px type, no small
// links anywhere on the page, and a single column at every width — a two-column "marketing
// panel beside the form" layout would push the password field off a phone in landscape, which is
// how a tablet is held in a truck.
//
// `searchParams` is a PROMISE in Next 16 and must be awaited, the same as `params` on the
// property record (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/
// page.md). Synchronous access worked pre-15 and is gone.

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; demo?: string | string[] }>
}) {
  const { next, demo } = await searchParams

  // ALREADY SIGNED IN? Leave. Rendering a login form to someone who holds a valid session is a
  // dead end — they tap Sign in, succeed, and land where they already could have gone. src/proxy.ts
  // only checks that a cookie is PRESENT and cannot make this call, because validity needs a
  // database it has no access to (docs/security-baseline.md § 2).
  const session = await getCurrentSession()

  // `isEnabledRole` guards the ROLE_HOME lookup: a `customer` session is declared-but-not-enabled
  // and its home is `/sign-in`, so redirecting on it would be an infinite loop. Falling through to
  // the form is the correct answer for a role that cannot use the app yet.
  if (session !== null && isEnabledRole(session.role)) {
    redirect(ROLE_HOME[session.role])
  }

  // A repeated `?next=` yields an array. Taking the first is arbitrary but must be deterministic;
  // the Action re-validates it as an in-app path either way, so a hostile value is rejected there
  // rather than trusted because it arrived in a known shape.
  const nextParam = Array.isArray(next) ? next[0] : next

  // ?demo=office|crew PRE-FILLS the shared demo login (TURF-074), so the landing page's call to
  // action is one tap to a filled form rather than copy, paste, copy, paste on a phone. It fills
  // the fields and nothing else: the visitor still presses Sign in, and the same Action checks
  // the same password.
  //
  // NOT gated on isDemoMode(), deliberately. These credentials are already printed on this
  // deployment's own landing page, so pre-filling discloses nothing new — and TURF-036 keeps the
  // demo flag to one job (the banner) so the demo and the owner's deployment run identical code.
  const demoAccount = demoAccountFor(Array.isArray(demo) ? demo[0] : demo)

  return (
    // Vertically centred on a tall screen, top-aligned once the form no longer fits — `py-10`
    // plus `justify-center` on a `min-h-dvh` flex column does both without a media query. On a
    // phone in landscape the form scrolls instead of being clipped, which a fixed centre does not.
    <main
      id="public-main"
      className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10"
    >
      <div className="mb-8">
        {/*
          The wordmark, not a logo image: there is no logo yet, and a placeholder graphic on the
          first screen a hiring manager sees is worse than confident type. Archivo at its heaviest
          weight — the squared grotesque is the whole visual identity, and this is the one screen
          with room to show it.
        */}
        <p className="font-display text-3xl font-bold tracking-tight text-ink">
          {/* ADR-0004: never a hardcoded literal. */}
          {brand.name}
        </p>
        <h1 className="mt-6 font-display text-2xl font-bold tracking-tight text-ink">Sign in</h1>
        <p className="mt-1.5 text-base text-ink-muted">
          Crew and office use the same sign-in. Your route loads straight after.
        </p>
      </div>

      {demoAccount === undefined ? null : (
        <p className="mb-5 rounded-sm border-2 border-hairline-strong px-3.5 py-3 text-base text-ink-muted">
          Filled in with the shared{' '}
          <strong className="font-semibold text-ink">{demoAccount.role}</strong> demo login.
          Press Sign in.
        </p>
      )}

      <SignInForm
        next={nextParam}
        prefill={
          demoAccount === undefined
            ? undefined
            : { email: demoAccount.email, password: demoAccount.password }
        }
      />

      {/*
        NO "forgot password" LINK, and the absence is deliberate rather than an oversight. Better
        Auth's reset flow needs an email sender, and the Notifier adapter is not wired yet
        (TURF-019) — a link to a route that silently sends nothing is worse than no link, because
        the user waits for an email that will never arrive. The owner can reset a password
        directly until then, and this is the one place a user would look for the affordance, so it
        is the right place for the note.
      */}
      <p className="mt-8 border-t border-hairline pt-5 text-base text-ink-muted">
        Locked out or need an account? The office sets those up — password reset by email isn’t
        switched on yet.
      </p>
    </main>
  )
}
