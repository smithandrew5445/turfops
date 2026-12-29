'use client'

import { useActionState } from 'react'

import { type PasswordState, submitConnectForm } from '@/actions/quickbooks'
import { FormError } from '@/components/shared/form-fields'
import { Button } from '@/components/ui/button'

const EMPTY: PasswordState = {}

/** Makes the password and shows it. We keep only a fingerprint of it, so it cannot be shown again. */
export function ConnectorPassword({ isConnected }: { isConnected: boolean }) {
  const [state, action, isPending] = useActionState(submitConnectForm, EMPTY)
  return (
    <form action={action} className="mt-2 space-y-3">
      <FormError state={state} />
      <div role="status">
        {state.password ? (
          <>
            <p className="text-base text-ink">Your password. Leave this page open until you’ve used it, because we can’t show it again.</p>
            <p className="tabular mt-2 inline-block rounded-sm border-2 border-hairline-strong bg-sunken px-3 py-2 text-xl font-semibold text-ink select-all">
              {state.password}
            </p>
          </>
        ) : null}
      </div>
      {isConnected && !state.password ? (
        <p className="max-w-prose text-base text-ink-muted">Lost it? Make a new one. The old one stops working, so the Web Connector will need the new one.</p>
      ) : null}
      {/* Gone once there is one to copy, so a stray click cannot replace it. */}
      {state.password ? null : (
        <Button type="submit" size="lg" variant={isConnected ? 'outline' : 'accent'} disabled={isPending}>
          {isPending ? 'Making one…' : isConnected ? 'Make a new password' : 'Make a password'}
        </Button>
      )}
    </form>
  )
}
