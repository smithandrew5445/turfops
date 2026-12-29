import { err, ok, type Result } from '@/lib/result'

import type { DnsRecord, EmailDomain, EmailDomains } from './email-domain'
import { NOTIFIER_ERROR_CODES, type ChannelSender } from './types'

// RESEND, THE EMAIL VENDOR, AND THE ONLY FILE THAT KNOWS IT. Plain `fetch`, no SDK: four endpoints.

const API = 'https://api.resend.com'
const TIMEOUT_MS = 10_000

export type EmailSenderConfig = { apiKey: string; from: string; replyTo: string }

/** The key, or null when this deployment has none. The public demo has none, so it cannot send. */
export function emailApiKey(): string | null {
  return process.env.RESEND_API_KEY?.trim() || null
}

/** Quotes a display name, so a comma or a quote in a business name cannot change who it is from. */
export function fromHeader(name: string, email: string): string {
  return `"${name.replace(/["\\\r\n]/g, '')}" <${email}>`
}

async function call(
  apiKey: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Result<Record<string, unknown>>> {
  try {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const data: unknown = await response.json().catch(() => null)
    if (response.ok && typeof data === 'object' && data !== null) return ok(data as Record<string, unknown>)
    // The vendor's words go to the log, never to a screen.
    console.error(`[email] ${method} ${path} answered ${response.status}`)
    return err({
      code: NOTIFIER_ERROR_CODES.channelUnavailable,
      message:
        response.status === 429
          ? 'The daily email limit was reached. We will try again tomorrow.'
          : response.status === 422
            ? 'The email service did not accept that address.'
            : 'The email service did not answer. We will try again.',
    })
  } catch {
    return err({
      code: NOTIFIER_ERROR_CODES.channelUnavailable,
      message: 'The email service did not answer. We will try again.',
    })
  }
}

export function createResendSender(config: EmailSenderConfig): ChannelSender {
  return {
    channel: 'email',
    canReach: (recipient) => Boolean(recipient.email),
    async send(notification) {
      const sent = await call(
        config.apiKey,
        'POST',
        '/emails',
        {
          from: config.from,
          reply_to: config.replyTo,
          to: [notification.recipient.email],
          subject: notification.subject,
          // Text only: it reads like a note from a person, and there is no markup to inject into.
          text: notification.body,
        },
        notification.idempotencyKey ? { 'Idempotency-Key': notification.idempotencyKey } : {},
      )
      if (!sent.ok) return sent
      return ok({ providerMessageId: typeof sent.data.id === 'string' ? sent.data.id : null })
    },
  }
}

export function parseDomain(data: Record<string, unknown>): EmailDomain | null {
  if (typeof data.id !== 'string') return null
  const records = Array.isArray(data.records) ? (data.records as Record<string, unknown>[]) : []
  return {
    id: data.id,
    isVerified: data.status === 'verified',
    records: records
      // Click tracking is optional and we do not track customers.
      .filter((record) => record.record !== 'Tracking')
      .map(
        (record): DnsRecord => ({
          type: String(record.type ?? ''),
          name: String(record.name ?? ''),
          value: String(record.value ?? '').replace(/^"|"$/g, ''),
          priority: typeof record.priority === 'number' ? record.priority : null,
          isFound: record.status === 'verified',
        }),
      ),
  }
}

export function createResendDomains(apiKey: string): EmailDomains {
  const read = async (id: string): Promise<Result<EmailDomain>> => {
    const found = await call(apiKey, 'GET', `/domains/${encodeURIComponent(id)}`)
    if (!found.ok) return found
    const domain = parseDomain(found.data)
    return domain ? ok(domain) : err({ code: 'EMAIL_DOMAIN_UNREADABLE', message: 'The email service sent an answer we could not read.' })
  }
  return {
    async register(name) {
      const created = await call(apiKey, 'POST', '/domains', { name, open_tracking: false, click_tracking: false })
      if (!created.ok) return created
      const domain = parseDomain(created.data)
      return domain ? ok(domain) : err({ code: 'EMAIL_DOMAIN_UNREADABLE', message: 'The email service sent an answer we could not read.' })
    },
    async check(id) {
      const asked = await call(apiKey, 'POST', `/domains/${encodeURIComponent(id)}/verify`)
      return asked.ok ? read(id) : asked
    },
  }
}
