'use client'

// The ONE place the outbox touches the server boundary (TURF-013).
//
// Isolated from src/offline/outbox.ts on purpose: importing the Server Actions pulls in the whole
// server module graph, and a queue whose state machine cannot be unit-tested without a database is
// not a queue anyone can trust. `createOutbox` takes a `send` function; this is the real one.
//
// The dispatch is a closed map over the three queueable actions rather than a dynamic lookup, so a
// string in IndexedDB written by an older app version cannot name an arbitrary Server Action.

import { completeVisit, skipVisit, startVisit } from '@/actions/visits'
import type { OutboxDeps } from './outbox'
import type { SendOutcome, SendRequest } from './outbox-entry'

const SENDERS = {
  startVisit,
  completeVisit,
  skipVisit,
} as const

export const sendOutboxRequest: OutboxDeps['send'] = async (
  request: SendRequest,
): Promise<SendOutcome> => {
  const action = SENDERS[request.action]

  // The Actions validate their own input with Zod (they are public endpoints), so nothing is
  // re-parsed here. `input` is passed as `unknown`, which is exactly their signature.
  const result = await action(request.input)

  if (!result.ok) return result
  const { visitId, wasAlreadyApplied } = result.data
  return { ok: true, data: { visitId, wasAlreadyApplied } }
}
