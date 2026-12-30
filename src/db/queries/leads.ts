import 'server-only'

import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'

import type {
  LeadGroup,
  LeadList,
  LeadListFilters,
  LeadListRow,
  LeadRecord,
  LeadView,
} from '@/components/office/lead-view-model'
import { db } from '@/db/client'
import { users } from '@/db/schema/auth'
import { customers } from '@/db/schema/customers'
import { leadEvents, leads } from '@/db/schema/leads'
import { quotes } from '@/db/schema/quotes'
import { can } from '@/lib/auth'
import { formatDate, formatWeekday, parseCalendarDate } from '@/lib/datetime'
import { isOpenStage, LEAD_LOST_REASON_LABEL, LEAD_SOURCE_LABEL, type LeadStage } from '@/lib/leads'

import type { Viewer } from './viewer'

const leadView = z.enum(['open', 'won', 'lost'])

/** A search covers every lead, so it drops the view: "have they called before?" includes the lost ones. */
export function parseLeadListFilters(searchParams: Record<string, unknown> = {}): LeadListFilters {
  const raw = Array.isArray(searchParams.q) ? searchParams.q[0] : searchParams.q
  const q = typeof raw === 'string' && raw.trim() !== '' && raw.length <= 80 ? raw.trim() : null
  return { q, view: q === null ? leadView.catch('open').parse(searchParams.view) : 'open' }
}

const LIST_COLUMNS = {
  id: leads.id,
  name: leads.name,
  phone: leads.phone,
  email: leads.email,
  addressLine1: leads.addressLine1,
  city: leads.city,
  request: leads.request,
  source: leads.source,
  sourceDetail: leads.sourceDetail,
  stage: leads.stage,
  lostReason: leads.lostReason,
  followUpOn: leads.followUpOn,
  receivedOn: leads.receivedOn,
} as const

export type LeadDbRow = Omit<LeadListRow, 'followUpLabel' | 'isDue' | 'receivedLabel' | 'answer'> & {
  answer?: LeadListRow['answer']
  addressLine1: string | null
  followUpOn: string | null
  receivedOn: string
}

function followUp(followUpOn: string | null, today: string): { followUpLabel: string | null; isDue: boolean } {
  if (followUpOn === null) return { followUpLabel: null, isDue: false }
  const date = parseCalendarDate(followUpOn)
  const daysLate = Math.round((parseCalendarDate(today).getTime() - date.getTime()) / 86_400_000)
  if (daysLate === 0) return { followUpLabel: 'Today', isDue: true }
  if (daysLate > 0) {
    return { followUpLabel: daysLate === 1 ? '1 day late' : `${daysLate} days late`, isDue: true }
  }
  // The weekday helps within the week; past that the full date is what gets written on a calendar.
  return { followUpLabel: daysLate >= -7 ? formatWeekday(date) : formatDate(date), isDue: false }
}

const viewOf = (stage: LeadStage): LeadView => (isOpenStage(stage) ? 'open' : stage === 'won' ? 'won' : 'lost')

function matches(row: LeadDbRow, q: string): boolean {
  const haystack = [
    row.name,
    row.phone,
    // So a number read off caller ID matches however it was typed.
    row.phone?.replace(/\D/g, ''),
    row.email,
    row.addressLine1,
    row.city,
    row.request,
    LEAD_SOURCE_LABEL[row.source],
    row.sourceDetail,
    row.lostReason === null ? null : LEAD_LOST_REASON_LABEL[row.lostReason],
  ]
    .join(' ')
    .toLowerCase()
  return q.toLowerCase().split(/\s+/).every((word) => haystack.includes(word))
}

/**
 * The open leads as a call list: who to call today, then who is coming up, then the ones nobody set a
 * date for, which are the ones that get forgotten. In memory, like the property list: a business this
 * size has hundreds of leads, not thousands.
 */
export function assembleLeadList(book: readonly LeadDbRow[], filters: LeadListFilters, today: string): LeadList {
  const { q } = filters
  const chosen = book
    .filter((row) => (q === null ? viewOf(row.stage) === filters.view : matches(row, q)))
    .map((row) => ({ row, ...followUp(row.followUpOn, today) }))

  const oldestFollowUp = [...chosen].sort(
    (a, b) =>
      // A yes goes cold fastest, so it is always the first call.
      Number(b.row.answer === 'yes') - Number(a.row.answer === 'yes') ||
      (a.row.followUpOn ?? a.row.receivedOn).localeCompare(b.row.followUpOn ?? b.row.receivedOn) ||
      a.row.name.localeCompare(b.row.name),
  )
  const newest = [...chosen].sort(
    (a, b) => b.row.receivedOn.localeCompare(a.row.receivedOn) || a.row.name.localeCompare(b.row.name),
  )

  type Entry = (typeof chosen)[number]
  const group = (key: string, title: string, entries: readonly Entry[]): LeadGroup => ({
    key,
    title,
    rows: entries.map(({ row, followUpLabel, isDue }) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      email: row.email,
      city: row.city,
      request: row.request,
      source: row.source,
      sourceDetail: row.sourceDetail,
      stage: row.stage,
      lostReason: row.lostReason,
      followUpLabel,
      isDue,
      answer: row.answer ?? null,
      receivedLabel: formatDate(parseCalendarDate(row.receivedOn)),
    })),
  })

  const groups =
    q !== null || filters.view !== 'open'
      ? [group('all', '', newest)]
      : [
          group('due', 'Call today', oldestFollowUp.filter((entry) => entry.isDue)),
          group('later', 'Coming up', oldestFollowUp.filter((e) => !e.isDue && e.followUpLabel !== null)),
          group('undated', 'No follow-up date', oldestFollowUp.filter((e) => e.followUpLabel === null)),
        ]

  const count = (view: LeadView) => book.filter((row) => viewOf(row.stage) === view).length
  return {
    groups: groups.filter((g) => g.rows.length > 0),
    total: chosen.length,
    counts: { open: count('open'), won: count('won'), lost: count('lost'), all: book.length },
    filters,
  }
}

export async function getLeadList(viewer: Viewer, filters: LeadListFilters, today: string): Promise<LeadList> {
  if (!can(viewer.role, 'lead:manage')) return assembleLeadList([], filters, today)
  const answered = await db
    .select({ leadId: quotes.leadId, status: quotes.status })
    .from(quotes)
    .where(inArray(quotes.status, ['accepted', 'declined']))
    .orderBy(asc(quotes.createdAt))
  const answers = new Map(answered.map(({ leadId, status }) => [leadId, status === 'accepted' ? ('yes' as const) : ('no' as const)]))
  // A new price since then is waiting for a new answer.
  const waiting = await db.select({ leadId: quotes.leadId }).from(quotes).where(eq(quotes.status, 'open'))
  for (const { leadId } of waiting) answers.delete(leadId)
  const rows = await db.select(LIST_COLUMNS).from(leads)
  return assembleLeadList(
    rows.map((row) => ({ ...row, answer: isOpenStage(row.stage) ? (answers.get(row.id) ?? null) : null })),
    filters,
    today,
  )
}

/** One lead with its history, or null when it does not exist or this viewer may not see it. */
export async function getLead(id: string, viewer: Viewer, today: string): Promise<LeadRecord | null> {
  if (!can(viewer.role, 'lead:manage')) return null
  // A malformed id would reach Postgres as an invalid uuid and 500 instead of 404.
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null

  const [row] = await db
    .select({
      ...LIST_COLUMNS,
      state: leads.state,
      postalCode: leads.postalCode,
      propertyType: leads.propertyType,
      customerId: customers.id,
      customerName: customers.name,
    })
    .from(leads)
    .leftJoin(customers, and(eq(leads.customerId, customers.id), isNull(customers.deletedAt)))
    .where(eq(leads.id, id))
  if (row === undefined) return null

  const events = await db
    .select({
      id: leadEvents.id,
      note: leadEvents.note,
      toStage: leadEvents.toStage,
      occurredAt: leadEvents.occurredAt,
      who: users.name,
    })
    .from(leadEvents)
    .leftJoin(users, eq(leadEvents.userId, users.id))
    .where(eq(leadEvents.leadId, id))
    .orderBy(desc(leadEvents.occurredAt), asc(leadEvents.id))

  const { customerId, customerName, receivedOn, ...lead } = row
  return {
    ...lead,
    ...followUp(row.followUpOn, today),
    receivedLabel: formatDate(parseCalendarDate(receivedOn)),
    customer: customerId === null || customerName === null ? null : { id: customerId, name: customerName },
    history: events.map(({ occurredAt, ...event }) => ({ ...event, whenLabel: formatDate(occurredAt) })),
  }
}

/** Accounts a won lead can be added to. Closed ones are left out: they should be reopened first. */
export async function getCustomerChoices(viewer: Viewer): Promise<{ id: string; name: string }[]> {
  if (!can(viewer.role, 'customer:read:list')) return []
  return db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .where(and(isNull(customers.deletedAt), eq(customers.status, 'active')))
    .orderBy(asc(customers.name))
}
