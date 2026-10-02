'use client'

// 'use client' IS JUSTIFIED, AND IT IS NOT WHAT MAKES THE FORM WORK.
//
// Required justification per docs/standards.md § React and Next.js. Two hooks need a client
// boundary, and neither of them is load-bearing for submitting:
//
//   useActionState — holds the failure message across attempts and preserves the typed email.
//   useFormStatus  — drives the disable-on-submit and the visible pending label, so a gloved
//                    thumb on a slow connection does not tap "Sign in" four times.
//
// WITHOUT JAVASCRIPT THIS FORM STILL SUBMITS. `<form action={serverAction}>` is a native form
// POST through Next's progressive-enhancement path (ADR-0002), so the owner signing in at 4am
// before the bundle has finished loading over a truck-stop connection still gets in. The two
// hooks degrade to "no inline message, no pending state" — the submit itself is unaffected. That
// ordering is the whole reason this is an Action and not a `fetch`.

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import { signIn, type SignInState } from '@/actions/sign-in'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'

const ERROR_REGION_ID = 'sign-in-error'

const EMPTY: SignInState = {}

/**
 * Separate component because `useFormStatus` reads the status of the form it is rendered
 * INSIDE — called in the same component that renders `<form>`, it would always report idle.
 */
function SubmitButton() {
  const { pending } = useFormStatus()

  return (
    <Button
      type="submit"
      variant="accent"
      // `field-lg` (64px) rather than `field` (48px): this is the only committing action on the
      // screen, it is tapped in gloves, and it matches the weight "Complete" carries in the
      // field action bar. The hi-vis slab is spent here, once, per palette's one-accent rule.
      size="field-lg"
      block
      // Disable-on-submit with a VISIBLE pending state, never a silent one. `aria-disabled` is
      // not used in its place: a genuinely disabled submit is what stops a double POST, and a
      // duplicate sign-in POST is what trips the 3-per-10s rate limit on the user's own behalf.
      disabled={pending}
      className="text-xl"
    >
      {pending ? 'Signing in…' : 'Sign in'}
    </Button>
  )
}

export function SignInForm({
  next,
  prefill,
}: {
  next?: string
  /** The shared demo login, when the visitor arrived from a landing-page "Sign in as" button. */
  prefill?: { email: string; password: string }
}) {
  const [state, formAction] = useActionState(signIn, EMPTY)

  // `state.result` is a Result (ADR-0003) and is only ever the error branch — a success
  // redirects and never returns. Reading `.ok` rather than truthiness is what makes TypeScript
  // narrow to the error, so the message cannot be read off a success shape that does not exist.
  const error = state.result && !state.result.ok ? state.result.error : undefined

  return (
    <form action={formAction} noValidate className="space-y-5">
      {/*
        THE ERROR REGION IS ALWAYS IN THE DOM, and that is deliberate. A live region inserted at
        the same moment its text appears is frequently not announced at all — the screen reader
        has nothing to observe changing. An empty container that later fills is announced
        reliably (docs/standards.md § Accessibility: errors announced, not just coloured red).

        `role="alert"` (assertive): a failed sign-in must interrupt, because the user is
        otherwise waiting on a page transition that is never coming. Colour is a SECOND signal
        here, never the only one — there is real text, and the inputs carry aria-invalid.
      */}
      <div id={ERROR_REGION_ID} role="alert" aria-live="assertive" className="min-h-0">
        {error ? (
          <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
            {error.message}
            {/*
              The wait time, when the API gave us one. Plain seconds, not a countdown timer: a
              ticking number is another moving thing on a screen someone is squinting at, and it
              would need an interval that keeps the component re-rendering for no decision the
              user makes differently.
            */}
            {state.retryAfterSeconds === undefined ? null : (
              <>
                {' '}
                <span className="tabular whitespace-nowrap">
                  About {state.retryAfterSeconds} second
                  {state.retryAfterSeconds === 1 ? '' : 's'}.
                </span>
              </>
            )}
          </p>
        ) : null}
      </div>

      {/*
        `next` rides as a hidden field rather than being read from the URL inside the Action.
        The Action re-validates it as an in-app path regardless (safeRedirectTarget) — a hidden
        field is client-supplied input and is trusted exactly as little as a query parameter.
      */}
      {next === undefined ? null : <input type="hidden" name="next" value={next} />}

      <TextField
        id="sign-in-email"
        name="email"
        label="Email"
        // `type="email"` brings up the keyboard with @ on it, which matters more than validation
        // does on a tablet.
        type="email"
        autoComplete="email"
        // A password manager filling both fields is the fastest and safest path in, especially
        // in gloves. Nothing here fights it.
        required
        // Email addresses are never capitalised and autocorrect mangles them. Both off.
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        // Focus lands here on load for a keyboard user, and the field is empty on first visit.
        // Not `autoFocus` on a re-render after failure — see defaultValue below.
        defaultValue={state.email ?? prefill?.email ?? ''}
        // Points at the shared error region: the message is form-level (which credential was
        // wrong is deliberately not disclosed), so both fields reference the same text.
        describedBy={error ? ERROR_REGION_ID : undefined}
        isInvalid={error !== undefined}
      />

      <TextField
        id="sign-in-password"
        name="password"
        label="Password"
        type="password"
        // `current-password`, not `new-password`: this is a sign-in, and the wrong token here is
        // what makes a password manager offer to generate a new password instead of filling the
        // saved one.
        autoComplete="current-password"
        required
        // Only ever the PUBLIC demo password (see the sign-in page). Otherwise empty, as before.
        defaultValue={prefill?.password}
        describedBy={error ? ERROR_REGION_ID : undefined}
        isInvalid={error !== undefined}
      />

      {/*
        A real <button type="submit"> inside a <form>, so Enter submits from either field with no
        keydown handler. That is the browser's behaviour and it is worth not breaking.
      */}
      <SubmitButton />
    </form>
  )
}
