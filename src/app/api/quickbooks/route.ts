import { after } from 'next/server'

import { answerConnector } from '@/accounting/quickbooks'
import { readCall, writeAnswer } from '@/adapters/accounting/quickbooks-desktop'
import { db } from '@/db/client'
import { businessLocalDate, businessLocalHour } from '@/lib/datetime'
import { rateLimitKeyForRequest } from '@/lib/http/client-ip'
import { consume } from '@/lib/rate-limit/consume'
import { queueInvoiceReminders } from '@/messaging/daily'
import { getSettings, senderFor, sendQueued } from '@/messaging/outbox'

// WHERE THE WEB CONNECTOR CALLS (TURF-092). Public because it has no session: it signs in with the password
// from Settings, and every later call carries the ticket that got it.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A page of 100 trimmed invoices is well under 100 KB. */
const MAX_BYTES = 4_000_000
const SIGN_INS = { window: 600, max: 30 }

const xml = (body: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/xml; charset=utf-8' } })

/** Reads at most `MAX_BYTES`, whatever the length header claims. */
async function readBody(request: Request): Promise<string | null> {
  if (request.body === null) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > MAX_BYTES) return null
    chunks.push(chunk)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

export async function POST(request: Request): Promise<Response> {
  const body = await readBody(request)
  const call = body === null ? null : readCall(body)
  if (call === null) return new Response('This address is only for the QuickBooks Web Connector.', { status: 400 })

  if (call.method === 'authenticate' && !(await consume(db, rateLimitKeyForRequest(request, 'quickbooks'), SIGN_INS)).allowed) {
    return xml(writeAnswer(call.method, ['', 'nvu']))
  }
  const reply = await answerConnector(db, call)
  if (reply === null) return new Response('Unknown request.', { status: 400 })
  if (reply.didFinish) after(sendWhatIsDue)
  return xml(writeAnswer(call.method, reply.answer))
}

/**
 * The best moment to remind anyone is right after hearing who has paid. Never at night, though: the PC may
 * be on at midnight, and the morning run picks up whatever waits.
 */
async function sendWhatIsDue(): Promise<void> {
  const hour = businessLocalHour()
  if (hour < 7 || hour >= 19) return
  const settings = await getSettings(db)
  await db.transaction((tx) => queueInvoiceReminders(tx, settings, businessLocalDate()))
  await sendQueued(db, senderFor(settings))
}

/** The Web Connector checks that this address answers before it accepts the connection file. */
export function GET(): Response {
  return new Response('This address is for the QuickBooks Web Connector. Setup steps are in the app, under Settings, QuickBooks.', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
