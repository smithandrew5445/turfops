import { afterEach, describe, expect, it, vi } from 'vitest'

import { createResendSender, fromHeader, parseDomain } from './email-resend'

afterEach(() => vi.unstubAllGlobals())

const message = {
  kind: 'x', recipient: { email: 'a@example.com' }, subject: 'S', body: 'B', importance: 'important' as const, idempotencyKey: 'k1',
}
const sender = createResendSender({ apiKey: 'key', from: 'f@example.com', replyTo: 'r@example.com' })

describe('the email vendor', () => {
  it('sends text with the reply address and the repeat guard', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: 'm1' }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await sender.send(message)).toEqual({ ok: true, data: { providerMessageId: 'm1' } })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.headers).toMatchObject({ 'Idempotency-Key': 'k1' })
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'f@example.com', reply_to: 'r@example.com', to: ['a@example.com'], subject: 'S', text: 'B',
    })
  })

  it('turns a refusal or a dead connection into a plain failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', async () => Response.json({ message: 'secret detail' }, { status: 429 }))
    expect(await sender.send(message)).toMatchObject({ ok: false, error: { message: expect.stringContaining('daily email limit') } })
    vi.stubGlobal('fetch', async () => { throw new TypeError('network') })
    expect(await sender.send(message)).toMatchObject({ ok: false })
  })

  it('cannot have its sender changed by a business name', () => {
    expect(fromHeader('A" <evil@example.com>\r\nBcc: x', 'me@example.com')).toBe('"A <evil@example.com>Bcc: x" <me@example.com>')
  })

  it('reads the DNS records and leaves out tracking', () => {
    const domain = parseDomain({
      id: 'd1', status: 'pending',
      records: [
        { record: 'SPF', name: 'send', type: 'TXT', value: '"v=spf1 ~all"', status: 'verified' },
        { record: 'Tracking', name: 'links', type: 'CNAME', value: 'x' },
      ],
    })
    expect(domain).toEqual({
      id: 'd1', isVerified: false,
      records: [{ type: 'TXT', name: 'send', value: 'v=spf1 ~all', priority: null, isFound: true }],
    })
  })
})
