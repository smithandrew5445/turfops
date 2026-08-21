import { err, ok, type Result } from '@/lib/result'
import { createChannelNotifier } from './channel-notifier'
import {
  NOTIFIER_ERROR_CODES,
  type ChannelSender,
  type Notification,
  type NotificationChannel,
  type NotificationReceipt,
  type Notifier,
  type Recipient,
} from './types'

// In-memory Notifier. Tests never send real mail or push — both cost money at volume, and a
// test that emails a real address is a test nobody dares run twice.

export type SentMessage = {
  channel: NotificationChannel
  kind: string
  subject: string
  body: string
  to: string
}

export type FakeChannelSender = ChannelSender & {
  readonly sent: readonly SentMessage[]
  failNextWith(code: string): void
  reset(): void
}

/**
 * A channel sender that records instead of transmitting. `canReach` mirrors the real
 * channels' reachability rules so a test exercises the same skip logic: email needs an
 * address, push needs at least one subscription.
 */
export function createFakeChannelSender(channel: NotificationChannel): FakeChannelSender {
  const sent: SentMessage[] = []
  let pendingFailure: string | null = null
  let sequence = 0

  function addressFor(recipient: Recipient): string | null {
    if (channel === 'email') return recipient.email ?? null
    const first = recipient.pushSubscriptions?.[0]
    return first?.endpoint ?? null
  }

  return {
    channel,
    sent,

    canReach(recipient: Recipient): boolean {
      return addressFor(recipient) !== null
    },

    failNextWith(code: string): void {
      pendingFailure = code
    },

    reset(): void {
      sent.length = 0
      pendingFailure = null
      sequence = 0
    },

    async send(
      notification: Notification,
    ): Promise<Result<{ providerMessageId: string | null }>> {
      if (pendingFailure !== null) {
        const code = pendingFailure
        pendingFailure = null
        return err({ code, message: 'That notification could not be sent. It will retry.' })
      }

      const to = addressFor(notification.recipient)
      if (to === null) {
        return err({
          code: NOTIFIER_ERROR_CODES.invalidNotification,
          message: 'That recipient has no address for this channel.',
        })
      }

      sequence += 1
      sent.push({
        channel,
        kind: notification.kind,
        subject: notification.subject,
        body: notification.body,
        to,
      })
      return ok({ providerMessageId: `fake-${channel}-${sequence}` })
    },
  }
}

export type FakeNotifier = Notifier & {
  readonly email: FakeChannelSender
  readonly push: FakeChannelSender
  /** Everything sent on any channel, in order. */
  readonly outbox: readonly SentMessage[]
  reset(): void
}

export function createFakeNotifier(): FakeNotifier {
  const email = createFakeChannelSender('email')
  const push = createFakeChannelSender('push')
  const notifier = createChannelNotifier([email, push])

  return {
    email,
    push,

    get outbox(): readonly SentMessage[] {
      return [...email.sent, ...push.sent]
    },

    reset(): void {
      email.reset()
      push.reset()
    },

    async send(notification: Notification): Promise<Result<NotificationReceipt>> {
      return notifier.send(notification)
    },
  }
}
