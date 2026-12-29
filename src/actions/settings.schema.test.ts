import { describe, expect, it } from 'vitest'

import { fieldErrorsFrom } from '@/lib/field-errors'

import { createInvoiceSchema } from './invoices.schema'
import { businessSettingsSchema, messageTemplateSchema } from './settings.schema'

const business = { name: 'Smith Lawn', phone: '', website: '', mailingAddress: '', email: '' }
const errorsOf = (result: { success: boolean; error?: unknown }) => (result.success ? {} : fieldErrorsFrom(result.error as never))

describe('business settings', () => {
  it.each([
    ['smithlawn.example', 'https://smithlawn.example'],
    ['http://smithlawn.example/', 'http://smithlawn.example'],
    ['', null],
  ])('reads the website %s', (typed, saved) => {
    expect(businessSettingsSchema.parse({ ...business, website: typed }).website).toBe(saved)
  })

  it('refuses a website that is not one, and an email domain nobody can prove', () => {
    const errors = errorsOf(businessSettingsSchema.safeParse({ ...business, website: 'javascript:alert(1)', email: 'smith@gmail.com' }))
    expect(Object.keys(errors).sort()).toEqual(['email', 'website'])
  })
})

describe('message wording', () => {
  const message = { kind: 'invoice_late_1', subject: 'Late', body: 'Pay [amount]', isOn: 'on', waitDays: '3' }

  it('reads the switch and the days', () => {
    expect(messageTemplateSchema.parse(message)).toMatchObject({ isOn: true, waitDays: 3 })
    expect(messageTemplateSchema.parse({ ...message, isOn: undefined }).isOn).toBe(false)
  })

  it('refuses a misspelled blank, and days that are missing or silly', () => {
    expect(errorsOf(messageTemplateSchema.safeParse({ ...message, body: 'Pay [amuont]' }))).toHaveProperty('body')
    expect(errorsOf(messageTemplateSchema.safeParse({ ...message, waitDays: '' }))).toHaveProperty('waitDays')
    expect(errorsOf(messageTemplateSchema.safeParse({ ...message, waitDays: '99' }))).toHaveProperty('waitDays')
  })
})

describe('an invoice', () => {
  const invoice = { customerId: '66666666-6666-4666-8666-666666666666', number: '12', amount: '$1,240.50', sentOn: '2026-12-01', dueOn: '' }

  it('reads the amount exactly', () => {
    expect(createInvoiceSchema.parse(invoice).amount).toBe(1_240_500_000n)
  })

  it.each(['0', '-5', 'abc', '1.005'])('refuses the amount %s', (amount) => {
    expect(errorsOf(createInvoiceSchema.safeParse({ ...invoice, amount }))).toHaveProperty('amount')
  })

  it('refuses a due date before it was sent', () => {
    expect(errorsOf(createInvoiceSchema.safeParse({ ...invoice, dueOn: '2026-11-01' }))).toHaveProperty('dueOn')
  })
})
