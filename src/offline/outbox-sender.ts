'use client'

// The ONE place the outbox touches the server boundary (TURF-013).
//
// Isolated from src/offline/outbox.ts on purpose: importing the Server Actions pulls in the whole
// server module graph, and a queue whose state machine cannot be unit-tested without a database is
// not a queue anyone can trust. `createOutbox` takes a `send` function; this is the real one.
//
// The dispatch is a closed map over the four queueable actions rather than a dynamic lookup, so a
// string in IndexedDB written by an older app version cannot name an arbitrary Server Action.

import { recordEquipmentLog } from '@/actions/equipment-logs'
import { completeVisit, skipVisit, startVisit } from '@/actions/visits'
import type { OutboxDeps } from './outbox'
import type { OutboxAction, SendOutcome, SendRequest } from './outbox-entry'

/**
 * TYPED AS A TOTAL MAP OVER `OutboxAction`, which is what makes this exhaustive rather than merely
 * correct today: adding a fifth action to `QUEUEABLE_ACTIONS` without a sender here is a type error,
 * not a runtime `undefined` discovered on a tablet.
 */
const SENDERS: Record<OutboxAction, (input: unknown) => Promise<SendOutcome>> = {
  startVisit,
  completeVisit,
  skipVisit,
  recordEquipmentLog,
}

export const sendOutboxRequest: OutboxDeps['send'] = async (
  request: SendRequest,
): Promise<SendOutcome> => {
  const action = SENDERS[request.action]

  // The Actions validate their own input with Zod (they are public endpoints), so nothing is
  // re-parsed here. `input` is passed as `unknown`, which is exactly their signature.
  return action(request.input)
}
