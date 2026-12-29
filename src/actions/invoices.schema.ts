import { z } from 'zod'

import { dollarsToMicros, MICROS_PER_CENT } from '@/lib/money'

import { optionalCalendarDate, requiredText, uuidField } from './customers.schema'

export const TERM_DAYS = { due_on_receipt: 0, card_on_file: 0, net_15: 15, net_30: 30, net_60: 60 } as const

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export const createInvoiceSchema = z
  .object({
    customerId: z.string({ message: 'Choose a customer.' }).min(1, 'Choose a customer.').pipe(uuidField('The customer')),
    number: requiredText('An invoice number', 40),
    amount: requiredText('An amount', 20).transform((value, context) => {
      const micros = dollarsToMicros(value)
      if (micros === null || micros <= 0n || micros % MICROS_PER_CENT !== 0n || micros > 10_000_000_000_000n) {
        context.addIssue({ code: 'custom', message: 'Enter an amount like 240.00.' })
        return z.NEVER
      }
      return micros
    }),
    sentOn: optionalCalendarDate,
    /** Blank uses the customer's payment terms. */
    dueOn: optionalCalendarDate,
  })
  .refine((data) => data.sentOn === null || data.dueOn === null || data.dueOn >= data.sentOn, {
    message: 'The due date can’t be before the invoice was sent.',
    path: ['dueOn'],
  })

export const invoiceIdSchema = z.object({ id: uuidField('The invoice') })
