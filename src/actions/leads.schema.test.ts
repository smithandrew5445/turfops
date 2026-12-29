import { describe, expect, it } from 'vitest'

import { fieldErrorsFrom } from '@/lib/field-errors'

import { createLeadSchema, logLeadSchema, loseLeadSchema, winLeadSchema } from './leads.schema'

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const LEAD = { name: 'Victor Tran', phone: '(612) 555-0172', propertyType: 'residential', source: 'referral' }
const WIN = { id: ID, name: 'Victor Tran', addressLine1: '12 Elm St', city: 'Larkhaven', state: 'mn', postalCode: '55369', propertyType: 'residential' }

const errorsOf = (result: { success: boolean; error?: Parameters<typeof fieldErrorsFrom>[0] }) =>
  result.error === undefined ? {} : fieldErrorsFrom(result.error)

describe('adding a lead', () => {
  it('needs only a name, a way to reach them and a source', () => {
    expect(createLeadSchema.parse(LEAD)).toMatchObject({ email: null, addressLine1: null, followUpOn: null })
  })

  it('refuses a lead nobody can get back to, beside the phone field', () => {
    expect(errorsOf(createLeadSchema.safeParse({ ...LEAD, phone: ' ' })).phone).toMatch(/phone number or an email/)
    expect(createLeadSchema.safeParse({ ...LEAD, phone: '', email: 'v@example.com' }).success).toBe(true)
  })

  it('makes someone choose the source rather than guessing one', () => {
    expect(errorsOf(createLeadSchema.safeParse({ ...LEAD, source: '' })).source).toBeDefined()
  })

  it('drops a stage or a customer sent by hand', () => {
    const parsed = createLeadSchema.parse({ ...LEAD, stage: 'won', customerId: ID })
    expect(parsed).not.toHaveProperty('stage')
    expect(parsed).not.toHaveProperty('customerId')
  })
})

describe('moving a lead', () => {
  it('cannot be closed through the call log, which would skip the reason or the customer', () => {
    for (const stage of ['won', 'lost']) {
      expect(errorsOf(logLeadSchema.safeParse({ id: ID, stage })).stage).toBeDefined()
    }
  })

  it('needs a reason to be lost', () => {
    expect(errorsOf(loseLeadSchema.safeParse({ id: ID, reason: '' })).reason).toBeDefined()
  })
})

describe('winning a lead', () => {
  it('opens a new account when no customer is chosen', () => {
    expect(winLeadSchema.parse({ ...WIN, customerId: '' })).toMatchObject({ customerId: null, state: 'MN' })
  })

  it('names every missing part of the address at once', () => {
    const errors = errorsOf(winLeadSchema.safeParse({ ...WIN, state: '', postalCode: '' }))
    expect(Object.keys(errors).sort()).toEqual(['postalCode', 'state'])
  })

  it('rejects a customer id that is not one', () => {
    expect(errorsOf(winLeadSchema.safeParse({ ...WIN, customerId: 'x' })).customerId).toBeDefined()
  })
})
