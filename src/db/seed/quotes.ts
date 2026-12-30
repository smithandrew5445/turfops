import type { InferInsertModel } from 'drizzle-orm'

import type { quoteLines, quotes } from '@/db/schema/quotes'
import type { QuoteUnit } from '@/lib/quotes'

import { addDays, businessInstant } from './calendar'
import { TODAY } from './data'
import { seedId } from './ids'

// THE DEMO'S QUOTES (TURF-093): one waiting, one that became a customer, one that lost on price. Numbered
// below 1001 so they can never collide with one a visitor writes.

type Line = readonly [description: string, dollars: number, unit: QuoteUnit, timesPerYear?: number]

const specs: readonly {
  lead: string
  number: number
  ago: number
  status?: 'accepted' | 'declined'
  answeredAgo?: number
  note?: string
  lines: readonly Line[]
}[] = [
  {
    lead: 'alderbrook',
    number: 803,
    ago: 9,
    note: 'Covers all 24 units and the entrance. Snow is billed only when we come out.',
    lines: [
      ['Mow, trim and blow off all common areas', 410, 'visit', 26],
      ['Plow drives and shovel walks, 2 inches or more', 685, 'visit', 14],
      ['Spring cleanup', 950, 'once'],
    ],
  },
  { lead: 'cofield', number: 801, ago: 73, status: 'accepted', answeredAgo: 70, lines: [['Weekly service, no salt near the beds', 58, 'visit', 30]] },
  { lead: 'haugen', number: 802, ago: 47, status: 'declined', answeredAgo: 40, lines: [['Mow a half-acre lot', 72, 'visit', 26]] },
]

export const quoteRows: (InferInsertModel<typeof quotes> & { id: string })[] = specs.map((quote) => ({
  id: seedId('quote', quote.lead),
  leadId: seedId('lead', quote.lead),
  number: quote.number,
  // Predictable, which a real one never is. These people are invented.
  token: seedId('quote_token', quote.lead),
  note: quote.note ?? null,
  goodUntil: addDays(TODAY, 30 - quote.ago),
  status: quote.status ?? 'open',
  answeredAt: quote.answeredAgo === undefined ? null : businessInstant(addDays(TODAY, -quote.answeredAgo), '10:40'),
  createdAt: businessInstant(addDays(TODAY, -quote.ago), '10:40'),
}))

export const quoteLineRows: (InferInsertModel<typeof quoteLines> & { id: string })[] = specs.flatMap(({ lead, lines }) =>
  lines.map(([description, dollars, unit, timesPerYear = 1], position) => ({
    id: seedId('quote_line', `${lead}-${position}`),
    quoteId: seedId('quote', lead),
    position,
    description,
    priceMicros: BigInt(dollars) * 1_000_000n,
    unit,
    timesPerYear,
  })),
)
