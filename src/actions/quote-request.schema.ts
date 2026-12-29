import { z } from 'zod'

import { LEAD_SOURCES } from '@/lib/leads'

import { optionalEmail, optionalPhone, optionalText, requiredText } from './customers.schema'

/** What a stranger may tell us. Shorter limits than the office form, because anyone can post here. */
export const quoteRequestSchema = z
  .object({
    name: requiredText('Your name', 100),
    phone: optionalPhone,
    email: optionalEmail,
    addressLine1: optionalText(200),
    city: optionalText(120),
    request: requiredText('What you need done', 1_000),
    source: z.enum(LEAD_SOURCES, { message: 'Tell us how you heard about us.' }),
  })
  .refine((data) => data.phone !== null || data.email !== null, {
    message: 'Add a phone number or an email so we can get back to you.',
    path: ['phone'],
  })
