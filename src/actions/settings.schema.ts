import { z } from 'zod'

import { isMessageKind, MESSAGES, unknownBlanks } from '@/lib/messages'

import { optionalEmail, optionalPhone, optionalText, requiredText } from './customers.schema'

/** Mail providers whose domains nobody but them can verify, so we could never send from them. */
const SHARED_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'aol.com', 'comcast.net', 'att.net', 'proton.me',
])

export const domainOf = (email: string) => email.split('@')[1]?.toLowerCase() ?? ''

/** "smithlawn.com" is what people type, so the https is ours to add. */
const website = optionalText(300).transform((value, context) => {
  if (value === null) return null
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    if (!url.hostname.includes('.')) throw new Error('not a website')
    return url.origin + (url.pathname === '/' ? '' : url.pathname)
  } catch {
    context.addIssue({ code: 'custom', message: 'Enter your website like smithlawn.com.' })
    return z.NEVER
  }
})

export const businessSettingsSchema = z.object({
  name: requiredText('Your business name', 100),
  phone: optionalPhone,
  website,
  mailingAddress: optionalText(300),
  email: optionalEmail.refine((email) => email === null || !SHARED_MAIL_DOMAINS.has(domainOf(email)), {
    message: 'Use an address at your own website’s name, like office@smithlawn.com. We can’t send from this kind of address.',
  }),
})

const checkbox = z
  .string()
  .nullish()
  .transform((value) => value === 'on')

export const messageTemplateSchema = z
  .object({
    kind: z.string().refine(isMessageKind, 'Choose a message.'),
    subject: requiredText('A subject', 150),
    body: requiredText('A message', 5_000),
    isOn: checkbox,
    waitDays: z
      .string()
      .trim()
      .nullish()
      .transform((value) => (value ? value : null))
      .pipe(z.string().regex(/^\d{1,2}$/, 'Enter a number of days from 0 to 90.').transform(Number).nullable()),
  })
  .superRefine((data, context) => {
    if (!isMessageKind(data.kind)) return
    if (MESSAGES[data.kind].waitDays !== null && (data.waitDays === null || data.waitDays > 90)) {
      context.addIssue({ code: 'custom', path: ['waitDays'], message: 'Enter a number of days from 0 to 90.' })
    }
    for (const field of ['subject', 'body'] as const) {
      const [unknown] = unknownBlanks(data.kind, data[field])
      if (unknown !== undefined) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: `We don’t know what to put in [${unknown}]. Use one of the blanks listed below, or take it out.`,
        })
      }
    }
  })
