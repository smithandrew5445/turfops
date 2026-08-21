import type { Result } from '@/lib/result'

// The notification contract WE own. Email + web push today; SMS is OUT OF SCOPE
// (CLAUDE.md § Cost rules) and this interface is shaped so adding it later is a new channel
// module plus one array entry — not a reshape.
//
// HOW SMS STAYS ADDABLE WITHOUT CHANGING THIS FILE'S SHAPE
// The channel is not a method name. `send(notification)` takes a channel-agnostic message and
// a set of REQUESTED channels; each channel is a `ChannelSender` registered in the notifier.
// Adding SMS means writing `sms-<vendor>.ts` exporting a ChannelSender and adding 'sms' to
// NOTIFICATION_CHANNELS. Had this been `sendEmail()` / `sendPush()`, every caller and every
// delivery-preference row would need editing to gain a third option.
//
// The `body` is channel-agnostic plain text plus optional html, because a 160-character SMS,
// a push payload, and an email body are the same MESSAGE at different fidelities. Each
// channel renders down from the richest form it supports; none of them invent content.

export const NOTIFICATION_CHANNELS = ['email', 'push'] as const

export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number]

// ---------------------------------------------------------------------------
// Recipients
// ---------------------------------------------------------------------------

/**
 * A recipient's reachable addresses. All optional and independently absent, which is the
 * point: a homeowner very often has an email and no push subscription (CLAUDE.md § Known
 * future direction), and a channel with no address is skipped rather than failed.
 *
 * `smsNumber` is deliberately NOT declared. Declaring an unused field now would invite a
 * caller to populate it and imply a capability that does not exist. Adding it is additive.
 */
export type Recipient = {
  /** Our user id where one exists. Absent for a not-yet-registered customer contact. */
  userId?: string
  email?: string | null
  /** Web Push subscription endpoints. Plural: a crew member has a tablet and a phone. */
  pushSubscriptions?: readonly PushSubscription[]
}

/** A W3C Push API subscription, stored per device. Keys are opaque to us — they are the
 *  browser's, and only the push service can use them. */
export type PushSubscription = {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/**
 * Importance, which decides channel policy rather than styling.
 *
 * `important` messages are EMAIL-FIRST AND NEVER PUSH-ONLY (CLAUDE.md): a customer who never
 * installed the PWA or never granted notification permission must still receive an invoice or
 * a "crew arriving tomorrow" notice. `ambient` may be push-only — a crew "next stop ready"
 * ping is not worth an email.
 */
export type NotificationImportance = 'important' | 'ambient'

export type Notification = {
  /** Stable identifier for the KIND of message, e.g. 'invoice.ready', 'visit.tomorrow'.
   *  Used for delivery logging and, later, per-customer opt-outs by kind. */
  kind: string
  recipient: Recipient
  subject: string
  /** Plain text. The lowest common denominator every channel can render. */
  body: string
  /** Richer email body. A channel that cannot render html falls back to `body`. */
  html?: string
  /** Deep link into the app. Becomes a push action and an email button. */
  url?: string
  importance: NotificationImportance
  /**
   * Which channels to attempt. Absent means "the policy default for this importance".
   * A channel the recipient has no address for is reported as skipped, not failed.
   */
  channels?: readonly NotificationChannel[]
  /**
   * Idempotency key. A retried integration or a double-submitted action must not send a
   * customer two copies of the same invoice email.
   */
  idempotencyKey?: string
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type ChannelOutcome =
  | { channel: NotificationChannel; status: 'sent'; providerMessageId: string | null }
  /** No address for this channel, or policy excluded it. Not an error. */
  | { channel: NotificationChannel; status: 'skipped'; reason: string }
  /** The channel was attempted and failed. Carries our code, never the vendor's. */
  | { channel: NotificationChannel; status: 'failed'; code: string; message: string }
  /** Already sent under this idempotency key. */
  | { channel: NotificationChannel; status: 'duplicate'; providerMessageId: string | null }

export type NotificationReceipt = {
  kind: string
  outcomes: readonly ChannelOutcome[]
}

export const NOTIFIER_ERROR_CODES = {
  /** Malformed notification — blank subject, no recipient address at all. */
  invalidNotification: 'NOTIFY_INVALID',
  /** Every requested channel failed. The caller must surface this, never swallow it
   *  (ADR-0003 §4: an invoice that looks sent and was not). */
  allChannelsFailed: 'NOTIFY_ALL_CHANNELS_FAILED',
  /** A single channel's transport failure. Retryable. */
  channelUnavailable: 'NOTIFY_CHANNEL_UNAVAILABLE',
} as const

/**
 * One channel's transport. A vendor module (Resend, SES, web-push) exports exactly one of
 * these, which is what keeps a vendor swap to one file.
 */
export type ChannelSender = {
  channel: NotificationChannel
  /** Whether this recipient is reachable on this channel at all. */
  canReach(recipient: Recipient): boolean
  send(notification: Notification): Promise<Result<{ providerMessageId: string | null }>>
}

/**
 * The notifier. Returns a receipt describing EVERY channel's outcome rather than a bare
 * boolean, because "the push went out and the email bounced" is the state the office needs to
 * see. `ok: false` means nothing was delivered anywhere.
 */
export type Notifier = {
  send(notification: Notification): Promise<Result<NotificationReceipt>>
}

// ---------------------------------------------------------------------------
// Channel policy
// ---------------------------------------------------------------------------

/**
 * Which channels an importance level uses by default. Encoded here, not left to each caller,
 * so "important is never push-only" is one rule in one place rather than a convention every
 * future call site has to remember.
 */
export function defaultChannelsFor(
  importance: NotificationImportance,
): readonly NotificationChannel[] {
  return importance === 'important' ? ['email', 'push'] : ['push']
}

/**
 * Resolve the channels to attempt, enforcing the email-first rule.
 *
 * A caller asking for push-only on an `important` message gets email added back. This is not
 * a caller being overridden for tidiness: a homeowner without the PWA would otherwise never
 * learn their invoice is ready, which is exactly the failure ADR-0003 is written against.
 */
export function resolveChannels(notification: Notification): readonly NotificationChannel[] {
  const requested = notification.channels ?? defaultChannelsFor(notification.importance)
  if (notification.importance === 'important' && !requested.includes('email')) {
    return ['email', ...requested]
  }
  return requested
}
