import type { InferInsertModel } from 'drizzle-orm'

import type { invoices } from '@/db/schema/invoices'
import type { businessSettings } from '@/db/schema/messages'

import { addDays } from './calendar'
import { TODAY } from './data'
import { seedId } from './ids'

// THE DEMO'S INVOICES AND SETTINGS (TURF-090, TURF-091), as invented as everything else. The dates sit
// where the reminders fire, so the daily job always has something to write.

type InvoiceRow = InferInsertModel<typeof invoices>

const invoice = (customer: string, number: string, dollars: number, sentAgo: number, dueAgo: number, paidAgo?: number): InvoiceRow => ({
  id: seedId('invoice', number),
  customerId: seedId('customer', customer),
  number,
  amountMicros: BigInt(dollars) * 1_000_000n,
  sentOn: addDays(TODAY, -sentAgo),
  dueOn: addDays(TODAY, -dueAgo),
  paidOn: paidAgo === undefined ? null : addDays(TODAY, -paidAgo),
})

export const invoiceRows: readonly InvoiceRow[] = [
  invoice('larkhaven-dental', '1038', 1_240, 44, 14),
  invoice('cofield', '1041', 185, 18, 3),
  invoice('ridgeline-hoa', '1044', 3_600, 27, -3),
  invoice('hollen', '1045', 95, 4, -11),
  invoice('boyce', '1036', 240, 40, 25, 22),
]

export const businessSettingsRows: readonly (InferInsertModel<typeof businessSettings> & { id: number })[] = [
  {
    id: 1,
    name: 'Larkhaven Lawn & Snow',
    phone: '(612) 555-0188',
    website: 'https://larkhavenlawn.example',
    mailingAddress: 'PO Box 12, Larkhaven, MN 55369',
    email: 'office@larkhavenlawn.example',
    messagesOn: true,
  },
]
