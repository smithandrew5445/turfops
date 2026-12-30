import 'server-only'

import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'

import type { QuoteRecord } from '@/components/office/lead-view-model'
import { db } from '@/db/client'
import { leads } from '@/db/schema/leads'
import { emailOptOuts } from '@/db/schema/messages'
import { quoteLines, quotes } from '@/db/schema/quotes'
import { can } from '@/lib/auth'
import { formatDate, parseCalendarDate } from '@/lib/datetime'
import { formatMicros, microsToDollarString } from '@/lib/money'
import { priceText, QUOTE_UNIT_LABEL, type PricedLine } from '@/lib/quotes'
import { assembleResults, type SalesResults } from '@/lib/sales'
import { getMessageContent, getSettings, senderFor } from '@/messaging/outbox'
import { quoteUrl } from '@/messaging/quote-link'

import type { Viewer } from './viewer'

type QuoteRow = typeof quotes.$inferSelect
type LineRow = typeof quoteLines.$inferSelect

const toRecord = (quote: QuoteRow, lines: readonly LineRow[], today: string): QuoteRecord => ({
  number: quote.number,
  url: quoteUrl(quote.token),
  status: quote.status,
  isExpired: quote.status === 'open' && quote.goodUntil < today,
  note: quote.note,
  priceText: priceText(lines),
  goodUntilLabel: formatDate(parseCalendarDate(quote.goodUntil)),
  writtenLabel: formatDate(quote.createdAt),
  answeredLabel: quote.answeredAt === null ? null : formatDate(quote.answeredAt),
  answeredBy: quote.answeredBy,
  lines: lines.map((line) => ({
    description: line.description,
    price: microsToDollarString(line.priceMicros),
    priceLabel: formatMicros(line.priceMicros),
    unit: line.unit,
    unitLabel: QUOTE_UNIT_LABEL[line.unit].toLowerCase(),
    timesPerYear: line.timesPerYear,
  })),
})

const linesOf = (quoteId: string) => db.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.position))

/** The latest price we gave them. */
export async function getQuote(leadId: string, viewer: Viewer, today: string): Promise<QuoteRecord | null> {
  if (!can(viewer.role, 'lead:manage')) return null
  const [quote] = await db
    .select()
    .from(quotes)
    .where(and(eq(quotes.leadId, leadId), ne(quotes.status, 'replaced')))
    .orderBy(desc(quotes.createdAt))
    .limit(1)
  return quote === undefined ? null : toRecord(quote, await linesOf(quote.id), today)
}

/** Everything the link shows. No viewer: whoever holds the token is who it is for. */
export async function getQuoteByToken(token: string, today: string): Promise<{ quote: QuoteRecord; name: string } | null> {
  if (!/^[\w-]{20,60}$/.test(token)) return null
  const [row] = await db
    .select({ quote: quotes, name: leads.name, stage: leads.stage })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .where(eq(quotes.token, token))
  if (row === undefined) return null
  return { name: row.name, quote: toRecord(row.quote, await linesOf(row.quote.id), today) }
}

/** Whether "Email it" would really reach them, so the button is only there when it works. */
export async function canEmailQuote(email: string | null, viewer: Viewer): Promise<boolean> {
  if (!can(viewer.role, 'lead:manage') || email === null) return false
  if (senderFor(await getSettings(db)) === null || !(await getMessageContent(db, 'quote_sent')).isOn) return false
  const [optedOut] = await db.select().from(emailOptOuts).where(eq(emailOptOuts.email, email.trim().toLowerCase()))
  return optedOut === undefined
}

async function pricedLines(quoteIds: readonly string[]): Promise<ReadonlyMap<string, PricedLine[]>> {
  const byQuote = new Map<string, PricedLine[]>()
  if (quoteIds.length === 0) return byQuote
  for (const line of await db.select().from(quoteLines).where(inArray(quoteLines.quoteId, [...quoteIds])).orderBy(asc(quoteLines.position))) {
    byQuote.set(line.quoteId, [...(byQuote.get(line.quoteId) ?? []), line])
  }
  return byQuote
}

export async function getSalesResults(viewer: Viewer, since: string, today: string): Promise<SalesResults | null> {
  if (!can(viewer.role, 'lead:manage')) return null
  const closed = await db.execute<{ lead_id: string; closed_on: string }>(sql`
    select e.lead_id, max((e.occurred_at at time zone ${process.env.BUSINESS_TIME_ZONE ?? 'America/Chicago'})::date)::text as closed_on
    from lead_events e join leads l on l.id = e.lead_id and l.stage = e.to_stage
    where e.to_stage in ('won', 'lost') group by e.lead_id`)
  const closedOn = new Map([...closed].map((row) => [row.lead_id, row.closed_on]))
  const book = await db
    .select({ id: leads.id, name: leads.name, stage: leads.stage, source: leads.source, lostReason: leads.lostReason, receivedOn: leads.receivedOn })
    .from(leads)
  const live = await db.select().from(quotes).where(inArray(quotes.status, ['open', 'accepted'])).orderBy(asc(quotes.createdAt))
  const lines = await pricedLines(live.map((quote) => quote.id))
  const quoteOf = new Map(live.map((quote) => [quote.leadId, quote]))

  return assembleResults(
    book.map((lead) => {
      const quote = quoteOf.get(lead.id)
      return {
        ...lead,
        closedOn: closedOn.get(lead.id) ?? null,
        quote: quote === undefined ? null : {
          lines: lines.get(quote.id) ?? [],
          status: quote.status,
          writtenLabel: formatDate(quote.createdAt),
          isExpired: quote.goodUntil < today,
        },
      }
    }),
    since,
  )
}
