import { err, ok, type Result } from '@/lib/result'
import {
  NOTIFIER_ERROR_CODES,
  type ChannelOutcome,
  type ChannelSender,
  type Notification,
  type NotificationReceipt,
  type Notifier,
  resolveChannels,
} from './types'

// Composes per-channel senders into a Notifier. Vendor-free on purpose: this file holds the
// FAN-OUT POLICY (which channels, in what order, what counts as total failure) while each
// vendor module holds only its own transport.
//
// This is the seam that makes SMS additive: `createChannelNotifier([email, push, sms])`.

/**
 * Idempotency for sends. In-memory by default, which is honest about its limits: it stops the
 * double-submit and the retry-within-one-process, not a duplicate across two server instances.
 *
 * TODO(TURF-0xx): back this with a `notification_deliveries` table when billing notifications
 * ship — a duplicate invoice email across instances is the case that needs durable storage.
 */
export type SentRegistry = {
  has(key: string): Promise<boolean>
  remember(key: string, providerMessageId: string | null): Promise<void>
  get(key: string): Promise<string | null | undefined>
}

export function createInMemorySentRegistry(): SentRegistry {
  const seen = new Map<string, string | null>()
  return {
    async has(key) {
      return seen.has(key)
    },
    async remember(key, providerMessageId) {
      seen.set(key, providerMessageId)
    },
    async get(key) {
      return seen.get(key)
    },
  }
}

export function createChannelNotifier(
  senders: readonly ChannelSender[],
  options: { registry?: SentRegistry } = {},
): Notifier {
  const registry = options.registry ?? createInMemorySentRegistry()
  const byChannel = new Map(senders.map((sender) => [sender.channel, sender]))

  return {
    async send(notification: Notification): Promise<Result<NotificationReceipt>> {
      if (notification.subject.trim() === '' || notification.body.trim() === '') {
        return err({
          code: NOTIFIER_ERROR_CODES.invalidNotification,
          message: 'That notification has no subject or body.',
        })
      }

      const channels = resolveChannels(notification)
      const outcomes: ChannelOutcome[] = []

      for (const channel of channels) {
        const sender = byChannel.get(channel)
        if (!sender) {
          // A channel requested but not configured. Skipped, not failed: an environment
          // without push keys should still send the email.
          outcomes.push({ channel, status: 'skipped', reason: 'channel not configured' })
          continue
        }

        if (!sender.canReach(notification.recipient)) {
          outcomes.push({ channel, status: 'skipped', reason: 'no address for this channel' })
          continue
        }

        // Keyed per channel: an email that succeeded and a push that failed must be retryable
        // independently, without resending the email.
        const key =
          notification.idempotencyKey === undefined
            ? null
            : `${notification.idempotencyKey}:${channel}`

        if (key !== null && (await registry.has(key))) {
          outcomes.push({
            channel,
            status: 'duplicate',
            providerMessageId: (await registry.get(key)) ?? null,
          })
          continue
        }

        const sent = await sender.send(notification)
        if (!sent.ok) {
          outcomes.push({
            channel,
            status: 'failed',
            code: sent.error.code,
            message: sent.error.message,
          })
          continue
        }

        if (key !== null) await registry.remember(key, sent.data.providerMessageId)
        outcomes.push({
          channel,
          status: 'sent',
          providerMessageId: sent.data.providerMessageId,
        })
      }

      // Total failure is an error the caller must handle; partial delivery is a receipt the
      // caller can inspect. Never silently swallowed either way (ADR-0003 §4).
      const delivered = outcomes.some(
        (outcome) => outcome.status === 'sent' || outcome.status === 'duplicate',
      )
      if (!delivered) {
        return err({
          code: NOTIFIER_ERROR_CODES.allChannelsFailed,
          message: 'We could not send that notification. It has not been delivered.',
        })
      }

      return ok({ kind: notification.kind, outcomes })
    },
  }
}
