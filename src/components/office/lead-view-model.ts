import type { LeadLostReason, LeadSource, LeadStage } from '@/lib/leads'

// The shapes the lead screens need, declared here because components may not import from `@/db/*`.

export type LeadView = 'open' | 'won' | 'lost'

export type LeadListFilters = { q: string | null; view: LeadView }

export type LeadListRow = {
  id: string
  name: string
  phone: string | null
  email: string | null
  city: string | null
  request: string | null
  source: LeadSource
  sourceDetail: string | null
  stage: LeadStage
  lostReason: LeadLostReason | null
  /** "Today", "3 days late", "Monday, Jan 4". Null when none is set or the lead is closed. */
  followUpLabel: string | null
  isDue: boolean
  receivedLabel: string
}

export type LeadGroup = { key: string; title: string; rows: readonly LeadListRow[] }

export type LeadList = {
  groups: readonly LeadGroup[]
  total: number
  counts: Record<LeadView, number> & { all: number }
  filters: LeadListFilters
}

export type LeadHistoryEntry = {
  id: string
  note: string | null
  toStage: LeadStage | null
  whenLabel: string
  who: string | null
}

export type LeadRecord = {
  id: string
  name: string
  phone: string | null
  email: string | null
  addressLine1: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  propertyType: 'residential' | 'commercial' | 'industrial' | 'municipal'
  request: string | null
  source: LeadSource
  sourceDetail: string | null
  stage: LeadStage
  lostReason: LeadLostReason | null
  followUpOn: string | null
  followUpLabel: string | null
  isDue: boolean
  receivedLabel: string
  customer: { id: string; name: string } | null
  history: readonly LeadHistoryEntry[]
}

export function leadListHref(view: LeadView): string {
  return view === 'open' ? '/leads' : `/leads?view=${view}`
}
