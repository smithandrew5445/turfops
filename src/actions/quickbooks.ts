'use server'

import { revalidatePath } from 'next/cache'

import { createConnectorPassword, disconnect } from '@/accounting/quickbooks'
import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { isDemoMode } from '@/lib/demo/demo-mode'
import { err, ok, type Result } from '@/lib/result'

import type { FormState } from './form-state'

// CONNECTING AND DISCONNECTING QUICKBOOKS (TURF-092). The checks themselves are in src/accounting/.

/** Makes a password, shown this once. Any earlier one stops working. */
export async function connectQuickbooks(): Promise<Result<{ password: string }>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  if (isDemoMode()) {
    return err({ code: 'NOT_ON_DEMO', message: 'This is the public demo, so real books can’t be connected to it.' })
  }
  const password = await createConnectorPassword(db)
  revalidatePath('/settings', 'layout')
  return ok({ password })
}

export async function disconnectQuickbooks(): Promise<Result<null>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  await disconnect(db)
  revalidatePath('/settings', 'layout')
  revalidatePath('/invoices')
  return ok(null)
}

export type PasswordState = FormState & { password?: string }

export async function submitConnectForm(previous: PasswordState): Promise<PasswordState> {
  const attempt = (previous.attempt ?? 0) + 1
  const result = await connectQuickbooks()
  return result.ok ? { attempt, password: result.data.password } : { attempt, error: result.error }
}

export async function submitDisconnectForm(): Promise<void> {
  await disconnectQuickbooks()
}
