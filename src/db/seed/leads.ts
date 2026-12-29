import type { InferInsertModel } from 'drizzle-orm'

import type { leadEvents, leads } from '@/db/schema/leads'
import type { LeadStage } from '@/lib/leads'

import { USER_OFFICE } from './accounts'
import { addDays, businessInstant } from './calendar'
import { IS_SNOW_SEASON, TODAY } from './data'
import { seedId } from './ids'

// THE DEMO'S LEADS (TURF-089). Everyone here is invented (fictional.test.ts checks). Dates hang off
// TODAY, so the list always opens with someone late, someone due and someone coming up.
//
// Keys are fixed rather than dated, so a run on another day moves these rows instead of adding more.

type LeadRow = InferInsertModel<typeof leads>
type LeadEventRow = InferInsertModel<typeof leadEvents>

const daysAgo = (days: number) => addDays(TODAY, -days)

type LeadSpec = Omit<LeadRow, 'id'> & {
  key: string
  /** Oldest first. The event that adds the lead is written for you. */
  history?: readonly { ago: number; note?: string; toStage?: LeadStage }[]
}

const WORK = IS_SNOW_SEASON
  ? { weekly: 'Driveway and front walk every time it snows. Leaves for work at 6am.', small: 'One-time clear-out. The city plow buried the end of the driveway.' }
  : { weekly: 'Weekly mowing. Mower died and they are done fixing it.', small: 'One-time mow before a graduation party. It has gotten long.' }

const specs: readonly LeadSpec[] = [
  {
    key: 'okafor',
    name: 'Denise Okafor',
    phone: '(612) 555-0171',
    addressLine1: '1622 Kestrel Ridge Ln',
    city: 'Larkhaven',
    state: 'MN',
    postalCode: '55369',
    request: WORK.weekly,
    source: 'referral',
    sourceDetail: 'Marge Hollen',
    stage: 'contacted',
    receivedOn: daysAgo(6),
    followUpOn: daysAgo(2),
    history: [{ ago: 5, toStage: 'contacted', note: 'Left a voicemail, then she texted back. Wants a price before the weekend.' }],
  },
  {
    key: 'tran',
    name: 'Victor Tran',
    phone: '(612) 555-0172',
    email: 'vtran@example.com',
    city: 'Fernhollow',
    request: WORK.small,
    source: 'web_search',
    stage: 'new',
    receivedOn: TODAY,
    followUpOn: TODAY,
  },
  {
    key: 'alderbrook',
    name: 'Alderbrook Townhomes',
    phone: '(612) 555-0173',
    email: 'board@alderbrook.example',
    addressLine1: '700 Alderbrook Cir',
    city: 'Larkhaven',
    state: 'MN',
    postalCode: '55311',
    propertyType: 'commercial',
    request: '24 units, mowing and snow. Current contract ends in the spring and the board wants two bids.',
    source: 'sign_or_truck',
    sourceDetail: 'the crew at Ridgeline Commons',
    stage: 'quoted',
    receivedOn: daysAgo(16),
    followUpOn: addDays(TODAY, 3),
    history: [
      { ago: 14, toStage: 'contacted', note: 'Talked to Joan on the board. Walked the site with her.' },
      { ago: 9, toStage: 'quoted', note: 'Sent the bid. The board votes at their next meeting.' },
    ],
  },
  {
    key: 'lindqvist',
    name: 'Paul Lindqvist',
    email: 'paul.lindqvist@example.com',
    city: 'Owlsbrook',
    request: 'Mulch for the front beds, maybe edging. Not in a hurry.',
    source: 'social',
    stage: 'contacted',
    receivedOn: daysAgo(20),
    followUpOn: null,
    history: [{ ago: 18, toStage: 'contacted', note: 'Emailed him photos of the bed we did on Arden Pl.' }],
  },
  {
    key: 'cofield',
    name: 'Renata Cofield',
    phone: '(612) 555-0174',
    addressLine1: '2207 Birch Hollow Way',
    city: 'Larkhaven',
    state: 'MN',
    postalCode: '55311',
    request: 'Weekly service. Last company salted her beds and killed them.',
    source: 'referral',
    sourceDetail: 'Dwayne Petrosky',
    stage: 'won',
    receivedOn: daysAgo(75),
    customerId: seedId('customer', 'cofield'),
    history: [
      { ago: 74, toStage: 'contacted', note: 'Told her we keep a no-salt list and the crew sees it at the stop.' },
      { ago: 70, toStage: 'won' },
    ],
  },
  {
    key: 'haugen',
    name: 'Carl Haugen',
    phone: '(612) 555-0175',
    city: 'Larkhaven',
    request: 'Wanted a price for a half-acre lot.',
    source: 'flyer',
    sourceDetail: 'Fall door hangers',
    stage: 'lost',
    lostReason: 'price',
    receivedOn: daysAgo(48),
    history: [
      { ago: 47, toStage: 'quoted' },
      { ago: 40, toStage: 'lost', note: 'Neighbor’s kid will do it for less. Said to try him again next year.' },
    ],
  },
]

export const leadRows: LeadRow[] = specs.map(({ key, history: _history, ...lead }) => ({
  ...lead,
  id: seedId('lead', key),
}))

export const leadEventRows: LeadEventRow[] = specs.flatMap(({ key, receivedOn, history = [] }) => {
  const shared = { leadId: seedId('lead', key), userId: USER_OFFICE }
  return [
    { ...shared, id: seedId('lead_event', `${key}-0`), toStage: 'new', occurredAt: businessInstant(receivedOn, '08:15') } as const,
    ...history.map(({ ago, note, toStage }, index) => ({
      ...shared,
      id: seedId('lead_event', `${key}-${index + 1}`),
      note: note ?? null,
      toStage: toStage ?? null,
      occurredAt: businessInstant(daysAgo(ago), '10:40'),
    })),
  ]
})
