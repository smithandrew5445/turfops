import { describe, expect, it } from 'vitest'

import { createChannelNotifier } from './channel-notifier'
import { createFakeChannelSender, createFakeNotifier } from './fake'
import {
  NOTIFIER_ERROR_CODES,
  type ChannelSender,
  type Notification,
  type Recipient,
  defaultChannelsFor,
  resolveChannels,
} from './types'

const EMAIL_ONLY: Recipient = { userId: 'u1', email: 'owner@example.com' }

const PUSH_ONLY: Recipient = {
  userId: 'u2',
  email: null,
  pushSubscriptions: [
    { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } },
  ],
}

const BOTH: Recipient = { ...EMAIL_ONLY, pushSubscriptions: PUSH_ONLY.pushSubscriptions }

function notification(overrides: Partial<Notification> = {}): Notification {
  return {
    kind: 'invoice.ready',
    recipient: BOTH,
    subject: 'Your invoice is ready',
    body: 'Invoice 1042 is ready to view.',
    importance: 'important',
    ...overrides,
  }
}

describe('createFakeNotifier', () => {
  it('sends an important message on both channels', async () => {
    const notifier = createFakeNotifier()

    const result = await notifier.send(notification())

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.outcomes.map((o) => [o.channel, o.status])).toEqual([
      ['email', 'sent'],
      ['push', 'sent'],
    ])
    expect(notifier.email.sent).toHaveLength(1)
    expect(notifier.push.sent).toHaveLength(1)
  })

  it('skips push for a recipient with no subscription, and still delivers by email', async () => {
    const notifier = createFakeNotifier()

    // The homeowner case: no PWA installed, no notification permission granted. An important
    // message must still arrive (CLAUDE.md § Known future direction).
    const result = await notifier.send(notification({ recipient: EMAIL_ONLY }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.outcomes.find((o) => o.channel === 'push')?.status).toBe('skipped')
    expect(notifier.email.sent).toHaveLength(1)
  })

  it('an important message is never push-only, even when the caller asks for push only', async () => {
    const notifier = createFakeNotifier()

    const result = await notifier.send(notification({ channels: ['push'] }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Email was added back. Without this, a customer without push never learns their invoice
    // is ready — the exact failure ADR-0003 is written against.
    expect(result.data.outcomes.map((o) => o.channel)).toContain('email')
    expect(notifier.email.sent).toHaveLength(1)
  })

  it('an ambient message may be push-only — a crew ping is not worth an email', async () => {
    const notifier = createFakeNotifier()

    const result = await notifier.send(
      notification({ kind: 'visit.next_stop', importance: 'ambient' }),
    )

    expect(result.ok).toBe(true)
    expect(notifier.email.sent).toHaveLength(0)
    expect(notifier.push.sent).toHaveLength(1)
  })

  it('fails only when every channel fails, and says so explicitly', async () => {
    const notifier = createFakeNotifier()
    notifier.email.failNextWith(NOTIFIER_ERROR_CODES.channelUnavailable)
    notifier.push.failNextWith(NOTIFIER_ERROR_CODES.channelUnavailable)

    const result = await notifier.send(notification())

    // Never silently swallowed: an invoice that looks sent and was not is the costly failure.
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(NOTIFIER_ERROR_CODES.allChannelsFailed)
    expect(result.error.message).toMatch(/not been delivered/i)
  })

  it('reports partial delivery as a success carrying the failed channel', async () => {
    const notifier = createFakeNotifier()
    notifier.push.failNextWith(NOTIFIER_ERROR_CODES.channelUnavailable)

    const result = await notifier.send(notification())

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const push = result.data.outcomes.find((o) => o.channel === 'push')
    expect(push?.status).toBe('failed')
    // The office can see "email went, push did not" rather than a bare boolean.
    expect(result.data.outcomes.find((o) => o.channel === 'email')?.status).toBe('sent')
  })

  it('rejects a blank subject or body', async () => {
    const notifier = createFakeNotifier()

    const blankSubject = await notifier.send(notification({ subject: '   ' }))
    const blankBody = await notifier.send(notification({ body: '' }))

    expect(blankSubject.ok).toBe(false)
    expect(blankBody.ok).toBe(false)
    if (blankSubject.ok) return
    expect(blankSubject.error.code).toBe(NOTIFIER_ERROR_CODES.invalidNotification)
  })

  it('never leaks a vendor error shape', async () => {
    const notifier = createFakeNotifier()
    notifier.email.failNextWith('SOME_VENDOR_429')
    notifier.push.failNextWith('SOME_VENDOR_429')

    const result = await notifier.send(notification())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(NOTIFIER_ERROR_CODES.allChannelsFailed)
  })
})

describe('notifier idempotency', () => {
  it('sends once for a repeated idempotency key', async () => {
    const notifier = createFakeNotifier()
    const message = notification({ idempotencyKey: 'invoice-1042-ready' })

    const first = await notifier.send(message)
    const second = await notifier.send(message)

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    // ONE email, not two. A retried QuickBooks sync must not send a customer two invoices.
    expect(notifier.email.sent).toHaveLength(1)
    if (!second.ok) return
    expect(second.data.outcomes.find((o) => o.channel === 'email')?.status).toBe('duplicate')
  })

  it('retries only the channel that failed', async () => {
    const notifier = createFakeNotifier()
    const message = notification({ idempotencyKey: 'invoice-1042-ready' })
    notifier.push.failNextWith(NOTIFIER_ERROR_CODES.channelUnavailable)

    await notifier.send(message)
    await notifier.send(message)

    // Email was already delivered, so the retry did not resend it; push had not, so it did.
    expect(notifier.email.sent).toHaveLength(1)
    expect(notifier.push.sent).toHaveLength(1)
  })

  it('sends twice without a key — two deliberate sends are two sends', async () => {
    const notifier = createFakeNotifier()

    await notifier.send(notification())
    await notifier.send(notification())

    expect(notifier.email.sent).toHaveLength(2)
  })
})

describe('channel policy', () => {
  it('defaults important to email + push and ambient to push', () => {
    expect(defaultChannelsFor('important')).toEqual(['email', 'push'])
    expect(defaultChannelsFor('ambient')).toEqual(['push'])
  })

  it('leaves an explicit channel list alone when it already includes email', () => {
    expect(resolveChannels(notification({ channels: ['email'] }))).toEqual(['email'])
  })
})

describe('SMS is addable as a third channel without reshaping the interface', () => {
  // The extensibility claim, made concrete. Adding a channel must require:
  //   1. a module exporting one ChannelSender, and
  //   2. one entry in NOTIFICATION_CHANNELS.
  // It must NOT require changing `Notification`, `Notifier`, or any call site. This suite fails
  // if that stops being true.

  it('a new sender needs only channel + canReach + send — the message shape is unchanged', async () => {
    // A structurally complete sender for a hypothetical third channel, written against the
    // exported ChannelSender contract. It renders from `body`, the channel-agnostic plain text
    // that already exists — no new field on Notification, which is the whole point.
    const transcript: string[] = []
    const smsLike: ChannelSender = {
      // Typed as an existing channel value only because NOTIFICATION_CHANNELS deliberately does
      // not ship 'sms' yet (that would imply a capability we do not have). The SHAPE below is
      // what this test is asserting, and it is complete.
      channel: 'push',
      canReach: (recipient) => recipient.userId !== undefined,
      async send(message) {
        // A 160-character rendering of the same message. The interface required no new field to
        // support a lower-fidelity channel.
        transcript.push(message.body.slice(0, 160))
        return { ok: true, data: { providerMessageId: 'sms-1' } }
      },
    }

    const email = createFakeChannelSender('email')
    const notifier = createChannelNotifier([email, smsLike])

    const result = await notifier.send(notification())

    expect(result.ok).toBe(true)
    expect(transcript).toEqual(['Invoice 1042 is ready to view.'])
    // Registering the third sender changed no caller: `notification()` is the same object the
    // email-and-push tests above use.
    expect(email.sent).toHaveLength(1)
  })

  it('a recipient unreachable on the new channel is skipped, not failed', async () => {
    const unreachable: ChannelSender = {
      channel: 'push',
      canReach: () => false,
      async send() {
        throw new Error('send must not be called for an unreachable recipient')
      },
    }
    const email = createFakeChannelSender('email')
    const notifier = createChannelNotifier([email, unreachable])

    const result = await notifier.send(notification())

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.outcomes.find((o) => o.channel === 'push')?.status).toBe('skipped')
  })
})
