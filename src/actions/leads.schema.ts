import { z } from 'zod'

import { LEAD_LOST_REASONS, LEAD_SOURCES, OPEN_LEAD_STAGES } from '@/lib/leads'

import {
  optionalCalendarDate,
  optionalEmail,
  optionalPhone,
  optionalPostalCode,
  optionalState,
  optionalText,
  requiredText,
  uuidField,
} from './customers.schema'
import { PROPERTY_TYPES } from './properties.schema'

const leadFields = {
  name: requiredText('A name'),
  phone: optionalPhone,
  email: optionalEmail,
  addressLine1: optionalText(),
  city: optionalText(120),
  state: optionalState,
  postalCode: optionalPostalCode,
  propertyType: z.enum(PROPERTY_TYPES, { message: 'Choose a kind of property.' }),
  request: optionalText(2_000),
  source: z.enum(LEAD_SOURCES, { message: 'Choose how they heard about you.' }),
  sourceDetail: optionalText(),
}

type Reachable = { phone: string | null; email: string | null }
const isReachable = (lead: Reachable) => lead.phone !== null || lead.email !== null
const REACHABLE = { message: 'Add a phone number or an email, so someone can get back to them.', path: ['phone'] }

export const createLeadSchema = z
  .object({ ...leadFields, followUpOn: optionalCalendarDate })
  .refine(isReachable, REACHABLE)

export const updateLeadSchema = z.object({ id: uuidField('The lead'), ...leadFields }).refine(isReachable, REACHABLE)

/** One save after a call: what was said, where it stands now, and when to call next. */
export const logLeadSchema = z.object({
  id: uuidField('The lead'),
  note: optionalText(2_000),
  stage: z.enum(OPEN_LEAD_STAGES, { message: 'Choose where this lead stands.' }),
  followUpOn: optionalCalendarDate,
})

export const loseLeadSchema = z.object({
  id: uuidField('The lead'),
  reason: z.enum(LEAD_LOST_REASONS, { message: 'Choose why.' }),
  note: optionalText(2_000),
})

export const reopenLeadSchema = z.object({ id: uuidField('The lead') })

/** The full address is required here and only here: a crew has to be able to drive to it. */
export const winLeadSchema = z
  .object({
    id: uuidField('The lead'),
    /** Blank opens a new account; an id adds the property to one we already have. */
    customerId: z
      .string()
      .nullish()
      .transform((value) => (value ? value : null))
      .pipe(uuidField('The customer').nullable()),
    name: requiredText('A name'),
    addressLine1: requiredText('A street address'),
    city: requiredText('City', 120),
    state: optionalState,
    postalCode: optionalPostalCode,
    propertyType: z.enum(PROPERTY_TYPES, { message: 'Choose a kind of property.' }),
  })
  .transform((data, context) => {
    const { state, postalCode, ...rest } = data
    if (state === null) context.addIssue({ code: 'custom', path: ['state'], message: 'State is required.' })
    if (postalCode === null) {
      context.addIssue({ code: 'custom', path: ['postalCode'], message: 'ZIP code is required.' })
    }
    return state === null || postalCode === null ? z.NEVER : { ...rest, state, postalCode }
  })
