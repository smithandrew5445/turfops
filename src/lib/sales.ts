import { isOpenStage, LEAD_LOST_REASON_LABEL, LEAD_SOURCE_LABEL, type LeadLostReason, type LeadSource, type LeadStage } from './leads'
import { formatMicros } from './money'
import { type PricedLine, priceText, type QuoteStatus, yearlyValue } from './quotes'

// HOW SALES ARE GOING (TURF-093), as counts he can check against his own memory rather than rates and charts.

export type SalesLead = {
  id: string
  name: string
  stage: LeadStage
  source: LeadSource
  lostReason: LeadLostReason | null
  receivedOn: string
  closedOn: string | null
  quote: { lines: readonly PricedLine[]; status: QuoteStatus; writtenLabel: string; isExpired: boolean } | null
}

export type SalesResults = {
  waiting: { id: string; name: string; priceText: string; writtenLabel: string; isAccepted: boolean; isExpired: boolean }[]
  waitingLabel: string
  won: number
  lost: number
  wonLabel: string
  wonWithoutQuote: number
  reasons: { label: string; count: number }[]
  sources: { label: string; leads: number; won: number; wonLabel: string }[]
}

const valueOf = (lead: SalesLead) => (lead.quote === null ? 0n : yearlyValue(lead.quote.lines))
const total = (leads: readonly SalesLead[]) => formatMicros(leads.reduce((sum, lead) => sum + valueOf(lead), 0n))

export function assembleResults(book: readonly SalesLead[], since: string): SalesResults {
  const waiting = book.filter((lead) => isOpenStage(lead.stage) && lead.quote !== null)
  const closed = book.filter((lead) => lead.closedOn !== null && lead.closedOn >= since)
  const won = closed.filter((lead) => lead.stage === 'won')
  const lost = closed.filter((lead) => lead.stage === 'lost')
  const received = book.filter((lead) => lead.receivedOn >= since)

  const reasons = new Map<LeadLostReason, number>()
  for (const { lostReason } of lost) if (lostReason !== null) reasons.set(lostReason, (reasons.get(lostReason) ?? 0) + 1)
  const sources = [...new Set(received.map((lead) => lead.source))].map((source) => {
    const mine = received.filter((lead) => lead.source === source)
    const mineWon = mine.filter((lead) => lead.stage === 'won')
    return { label: LEAD_SOURCE_LABEL[source], leads: mine.length, won: mineWon.length, wonLabel: total(mineWon) }
  })

  return {
    waiting: waiting
      .map((lead) => ({
        id: lead.id,
        name: lead.name,
        priceText: priceText(lead.quote?.lines ?? []),
        writtenLabel: lead.quote?.writtenLabel ?? '',
        isAccepted: lead.quote?.status === 'accepted',
        isExpired: lead.quote?.status === 'open' && lead.quote.isExpired,
      }))
      .sort((a, b) => Number(b.isAccepted) - Number(a.isAccepted)),
    waitingLabel: total(waiting),
    won: won.length,
    lost: lost.length,
    wonLabel: total(won),
    wonWithoutQuote: won.filter((lead) => lead.quote === null).length,
    reasons: [...reasons].map(([reason, count]) => ({ label: LEAD_LOST_REASON_LABEL[reason], count })).sort((a, b) => b.count - a.count),
    sources: sources.sort((a, b) => b.won - a.won || b.leads - a.leads || a.label.localeCompare(b.label)),
  }
}
