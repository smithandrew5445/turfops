import { describe, expect, it, vi } from 'vitest'

vi.mock('@/db/client', () => ({
  db: {
    select: () => {
      throw new Error('this viewer must not reach the database')
    },
  },
}))

import type { LeadDbRow } from './leads'

const { assembleLeadList, getLead, getLeadList, parseLeadListFilters } = await import('./leads')

const TODAY = '2026-12-29'
const OPEN = parseLeadListFilters({})

function lead(overrides: Partial<LeadDbRow> = {}): LeadDbRow {
  return {
    id: 'lead-1',
    name: 'Victor Tran',
    phone: '(612) 555-0172',
    email: null,
    addressLine1: null,
    city: 'Fernhollow',
    request: null,
    source: 'referral',
    sourceDetail: 'Marge Hollen',
    stage: 'new',
    lostReason: null,
    followUpOn: null,
    receivedOn: '2026-12-20',
    ...overrides,
  }
}

const shape = (book: LeadDbRow[], filters = OPEN) =>
  assembleLeadList(book, filters, TODAY).groups.map((g) => [g.title, g.rows.map((r) => r.id)])

describe('the call list', () => {
  it('puts who to call today first, most overdue at the top, and forgotten leads in their own group', () => {
    expect(
      shape([
        lead({ id: 'none' }),
        lead({ id: 'later', followUpOn: '2027-01-02' }),
        lead({ id: 'today', followUpOn: TODAY }),
        lead({ id: 'late', followUpOn: '2026-12-26' }),
      ]),
    ).toEqual([
      ['Call today', ['late', 'today']],
      ['Coming up', ['later']],
      ['No follow-up date', ['none']],
    ])
  })

  it('says how late a call is, and gives the weekday only while it is near', () => {
    const label = (followUpOn: string) =>
      assembleLeadList([lead({ followUpOn })], OPEN, TODAY).groups[0]?.rows[0]?.followUpLabel
    expect(label(TODAY)).toBe('Today')
    expect(label('2026-12-28')).toBe('1 day late')
    expect(label('2026-12-26')).toBe('3 days late')
    expect(label('2027-01-04')).toBe('Monday, Jan 4')
    expect(label('2027-02-01')).toBe('Feb 1, 2027')
  })

  it('keeps closed leads out of the open list and counts every view', () => {
    const list = assembleLeadList(
      [lead(), lead({ id: 'won', stage: 'won' }), lead({ id: 'lost', stage: 'lost', lostReason: 'price' })],
      OPEN,
      TODAY,
    )
    expect(list.total).toBe(1)
    expect(list.counts).toEqual({ open: 1, won: 1, lost: 1, all: 3 })
  })
})

describe('search', () => {
  const find = (q: string) => shape([lead({ stage: 'lost', lostReason: 'price' })], parseLeadListFilters({ q }))

  it('covers closed leads, so "have they called before?" gets an answer', () => {
    expect(find('tran')).toEqual([['', ['lead-1']]])
  })

  it('finds a phone number however it was typed', () => {
    expect(find('6125550172')).toHaveLength(1)
    expect(find('555-0172')).toHaveLength(1)
  })

  it('finds everyone one customer sent', () => {
    expect(find('hollen referral')).toHaveLength(1)
    expect(find('nobody')).toEqual([])
  })
})

describe('filters', () => {
  it('falls back to the open list for anything unknown', () => {
    expect(parseLeadListFilters({ view: 'x', q: 'y'.repeat(81) })).toEqual({ q: null, view: 'open' })
    expect(parseLeadListFilters({ view: 'lost' }).view).toBe('lost')
  })
})

describe('a crew device', () => {
  it('gets nothing, and no query runs', async () => {
    const crew = { role: 'crew' as const }
    expect((await getLeadList(crew, OPEN, TODAY)).counts.all).toBe(0)
    expect(await getLead('3f2504e0-4f89-41d3-9a0c-0305e82c3301', crew, TODAY)).toBeNull()
  })
})
