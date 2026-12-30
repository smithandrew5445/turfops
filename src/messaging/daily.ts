import 'server-only'

import { sql } from 'drizzle-orm'

import { requireAuthUrl } from '@/auth/config'
import { messageDeliveries } from '@/db/schema/messages'
import { formatDate, parseCalendarDate } from '@/lib/datetime'
import { greetingName, type MessageKind, type MessageValues } from '@/lib/messages'
import { formatMicros } from '@/lib/money'

import { quoteUrl } from './quote-link'
import { getMessageContent, getSettings, queueMessage, type Settings, type Writer } from './outbox'

// THE ONCE-A-DAY JOB (TURF-090, TURF-091): remind whoever is due a reminder, then tell the owner what
// today needs. Running it twice in a day changes nothing, because every message has a unique key.

/**
 * How late a reminder may still go out. Covers a day or two of missed runs, and is what stops turning
 * messages on from emailing everyone who has owed money since last spring.
 */
const GRACE_DAYS = 3

/**
 * How old our copy of QuickBooks may be before we stop reminding people about it. He may have recorded
 * their payment since. The reminders wait for the next check, which sends them itself.
 */
const FRESH_HOURS = 36
/** Long enough to cover a weekend with the office PC off. */
const QUIET_DAYS = 3

type InvoiceRow = {
  id: string; number: string; amount_micros: string; due_on: string; contact: string | null; email: string
}

/** Who to greet. A household's account name is a person; a company's is not, so "Hi Ridgeline" never goes out. */
export const contactName = sql`coalesce(c.billing_contact_name, case when c.type = 'residential' then c.name end)`

export function invoiceValues(invoice: Pick<InvoiceRow, 'number' | 'amount_micros' | 'due_on' | 'contact'>): MessageValues {
  return {
    'first name': greetingName(invoice.contact),
    'invoice number': invoice.number,
    amount: formatMicros(BigInt(invoice.amount_micros)),
    'due date': formatDate(parseCalendarDate(invoice.due_on)),
  }
}

export async function queueInvoiceReminders(writer: Writer, settings: Settings, today: string): Promise<number> {
  let queued = 0
  // Latest reminder first, so a customer who qualifies for two in one run gets only the later one.
  for (const [kind, direction] of [['invoice_late_2', 1], ['invoice_late_1', 1], ['invoice_due_soon', -1]] as const) {
    const { waitDays } = await getMessageContent(writer, kind)
    const goesOn = sql`i.due_on + ${(waitDays ?? 0) * direction}::int`
    const due = await writer.execute<InvoiceRow>(sql`
      select i.id, i.number, i.amount_micros::text, i.due_on::text,
             ${contactName} as contact, c.billing_email as email
      from invoices i join customers c on c.id = i.customer_id
      where i.paid_on is null and not i.reminders_paused and c.billing_email is not null
        and ${goesOn} between ${today}::date - ${GRACE_DAYS}::int and ${today}::date
        and (i.quickbooks_id is null or not exists (
          select 1 from quickbooks_connection q where q.password_hash is not null
            and (q.last_checked_at is null or q.last_checked_at < now() - ${FRESH_HOURS} * interval '1 hour')))
        and not exists (select 1 from message_deliveries d
                        where d.invoice_id = i.id and d.business_date = ${today}::date)`)
    for (const invoice of due) {
      const wrote = await queueMessage(writer, settings, {
        kind, about: invoice.id, to: invoice.email, invoiceId: invoice.id, values: invoiceValues(invoice),
      })
      if (wrote) queued += 1
    }
  }
  return queued
}

async function queueQuoteReminders(writer: Writer, settings: Settings, today: string): Promise<number> {
  let queued = 0
  for (const kind of ['quote_reminder_2', 'quote_reminder_1'] as const satisfies readonly MessageKind[]) {
    const { waitDays } = await getMessageContent(writer, kind)
    // Counted from the latest time it was quoted. A note logged after that means they are talking.
    const due = await writer.execute<{ id: string; name: string; email: string; quote_id: string; token: string | null }>(sql`
      select l.id, l.name, l.email, q.id as quote_id, open_quote.token
      from leads l
      join lateral (select e.id, e.occurred_at from lead_events e
                    where e.lead_id = l.id and e.to_stage = 'quoted'
                    order by e.occurred_at desc limit 1) q on true
      left join quotes open_quote on open_quote.lead_id = l.id and open_quote.status = 'open'
      where l.stage = 'quoted' and l.email is not null
        and (open_quote.good_until is null or open_quote.good_until >= ${today}::date)
        and (q.occurred_at at time zone ${process.env.BUSINESS_TIME_ZONE ?? 'America/Chicago'})::date + ${waitDays ?? 0}::int
            between ${today}::date - ${GRACE_DAYS}::int and ${today}::date
        and not exists (select 1 from lead_events later where later.lead_id = l.id and later.occurred_at > q.occurred_at)
        and not exists (select 1 from message_deliveries d where d.lead_id = l.id and d.business_date = ${today}::date)`)
    for (const lead of due) {
      const wrote = await queueMessage(writer, settings, {
        kind, about: lead.quote_id, to: lead.email, leadId: lead.id, 
        values: { 'first name': greetingName(lead.name), 'quote link': lead.token === null ? '' : quoteUrl(lead.token) },
      })
      if (wrote) queued += 1
    }
  }
  return queued
}

/** One email a day saying who to call and who owes money. Nothing to do means no email. */
async function queueMorningEmail(writer: Writer, settings: Settings, today: string): Promise<boolean> {
  if (!settings.morningEmailOn || settings.email === null) return false
  const calls = await writer.execute<{ id: string; name: string; phone: string | null; email: string | null; request: string | null; said_yes: boolean }>(sql`
    select id, name, phone, email, request,
           exists (select 1 from quotes q where q.lead_id = leads.id and q.status = 'accepted') as said_yes
    from leads
    where stage in ('new', 'contacted', 'quoted') and follow_up_on <= ${today}::date
    order by said_yes desc, follow_up_on, created_at limit 25`)
  const late = await writer.execute<{ number: string; customer: string; phone: string | null; amount_micros: string; days: number }>(sql`
    select i.number, c.name as customer, c.billing_phone as phone, i.amount_micros::text, (${today}::date - i.due_on) as days
    from invoices i join customers c on c.id = i.customer_id
    where i.paid_on is null and i.due_on < ${today}::date order by i.due_on limit 25`)
  const [quickbooks] = await writer.execute<{ is_quiet: boolean }>(sql`
    select coalesce(last_checked_at, connected_at) < now() - ${QUIET_DAYS} * interval '1 day' as is_quiet
    from quickbooks_connection where password_hash is not null`)
  if (calls.length === 0 && late.length === 0 && !quickbooks?.is_quiet) return false

  const base = requireAuthUrl()
  const lines = ['Good morning. Here is what needs you today.']
  if (quickbooks?.is_quiet) {
    lines.push(
      '',
      'QUICKBOOKS HAS GONE QUIET',
      `We haven’t heard from it in over ${QUIET_DAYS} days, so invoice reminders are waiting. Open QuickBooks and the Web Connector on your office computer.`,
      `${base}/settings/quickbooks`,
    )
  }
  if (calls.length > 0) {
    lines.push('', `CALL TODAY (${calls.length})`)
    for (const call of calls) {
      lines.push('', `${call.name}: ${call.phone ?? call.email}`)
      if (call.said_yes) lines.push('They said yes to your quote. Set a day.')
      if (call.request !== null) lines.push(call.request)
      lines.push(`${base}/leads/${call.id}`)
    }
  }
  if (late.length > 0) {
    lines.push('', `LATE INVOICES (${late.length})`)
    for (const row of late) {
      const days = row.days === 1 ? '1 day late' : `${row.days} days late`
      lines.push('', `${row.customer}: ${formatMicros(BigInt(row.amount_micros))}, ${days}${row.phone ? `, ${row.phone}` : ''}`)
    }
    lines.push('', quickbooks ? `See them all: ${base}/invoices` : `Mark any that have paid: ${base}/invoices`)
  }

  const count = calls.length + late.length + (quickbooks?.is_quiet ? 1 : 0)
  const written = await writer
    .insert(messageDeliveries)
    .values({
      idempotencyKey: `morning:${today}`,
      kind: 'morning_email',
      recipientEmail: settings.email,
      subject: count === 1 ? '1 thing to do today' : `${count} things to do today`,
      body: lines.join('\n'),
      businessDate: today,
    })
    .onConflictDoNothing({ target: messageDeliveries.idempotencyKey })
    .returning({ id: messageDeliveries.id })
  return written.length > 0
}

export type DailyReport = { quoteReminders: number; invoiceReminders: number; morningEmail: boolean }

export async function queueDailyMessages(writer: Writer, today: string): Promise<DailyReport> {
  const settings = await getSettings(writer)
  if (!settings.messagesOn) return { quoteReminders: 0, invoiceReminders: 0, morningEmail: false }
  return {
    quoteReminders: await queueQuoteReminders(writer, settings, today),
    invoiceReminders: await queueInvoiceReminders(writer, settings, today),
    morningEmail: await queueMorningEmail(writer, settings, today),
  }
}
