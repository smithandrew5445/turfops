import { z } from 'zod'

import { dollarsToMicros, MICROS_PER_CENT, type Micros } from '@/lib/money'
import { needsTimes, QUOTE_UNITS, type QuoteUnit } from '@/lib/quotes'

import { optionalCalendarDate, optionalText, requiredText, uuidField } from './customers.schema'

export const MOST_LINES = 10
const MOST_MICROS = 10_000_000_000_000n

export type QuoteLineInput = { description: string; priceMicros: Micros; unit: QuoteUnit; timesPerYear: number }

/** The lines arrive as `description-0`, `price-0` and so on, so the form works without JavaScript. */
function readLines(values: Record<string, unknown>, context: z.RefinementCtx): QuoteLineInput[] {
  const lines: QuoteLineInput[] = []
  const typed = (name: string, row: number) => {
    const value = values[`${name}-${row}`]
    return typeof value === 'string' ? value.trim() : ''
  }
  const problem = (name: string, row: number, message: string) => context.addIssue({ code: 'custom', path: [`${name}-${row}`], message })

  for (let row = 0; row < MOST_LINES; row += 1) {
    const [description, price, unit, times] = [typed('description', row), typed('price', row), typed('unit', row), typed('times', row)]
    if (description === '' && price === '') continue
    if (description === '') problem('description', row, 'Say what the work is.')
    if (description.length > 200) problem('description', row, 'That is too long.')
    const priceMicros = dollarsToMicros(price)
    if (priceMicros === null || priceMicros <= 0n || priceMicros % MICROS_PER_CENT !== 0n || priceMicros > MOST_MICROS) {
      problem('price', row, 'Enter a price like 45.00.')
      continue
    }
    const known = QUOTE_UNITS.find((option) => option === unit)
    if (known === undefined) {
      problem('unit', row, 'Choose how it’s charged.')
      continue
    }
    const timesPerYear = needsTimes(known) ? Number(times) : 1
    if (!/^\d{0,3}$/.test(times) || !(timesPerYear >= 1 && timesPerYear <= 366)) {
      problem('times', row, 'Enter a rough number, like 26.')
      continue
    }
    lines.push({ description, priceMicros, unit: known, timesPerYear })
  }
  return lines
}

export const saveQuoteSchema = z.record(z.string(), z.unknown()).transform((values, context) => {
  const lines = readLines(values, context)
  if (lines.length === 0 && context.issues.length === 0) {
    context.addIssue({ code: 'custom', path: ['description-0'], message: 'Add at least one line.' })
  }
  const rest = z
    .object({
      leadId: uuidField('The lead'),
      note: optionalText(2_000),
      goodUntil: optionalCalendarDate,
      send: z.string().nullish().transform((value) => value === 'email'),
    })
    .safeParse(values)
  if (!rest.success) {
    for (const issue of rest.error.issues) context.addIssue({ code: 'custom', path: issue.path, message: issue.message })
    return z.NEVER
  }
  return { ...rest.data, lines }
})

export const QUOTE_NO_REASONS = { price: 'The price', chose_someone_else: 'I found someone else', other: 'Something else' } as const

const token = z.string().regex(/^[\w-]{20,60}$/)

export const answerQuoteSchema = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal('yes'), token, name: requiredText('Your name', 100) }),
  z.object({
    answer: z.literal('no'),
    token,
    reason: z.enum(['price', 'chose_someone_else', 'other']).catch('other'),
    note: optionalText(500),
  }),
])
