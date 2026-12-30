// AUTOMATIC MESSAGES (TURF-090): what each one is for, when it goes, and its starting wording.
// The owner can change the wording, the timing and whether it goes at all. A saved change lives in
// `message_templates`; until then these defaults are what is sent.

export const MESSAGE_KINDS = [
  'lead_reply',
  'quote_sent',
  'quote_reminder_1',
  'quote_reminder_2',
  'invoice_due_soon',
  'invoice_late_1',
  'invoice_late_2',
  'invoice_thanks',
] as const
export type MessageKind = (typeof MESSAGE_KINDS)[number]

export function isMessageKind(value: unknown): value is MessageKind {
  return typeof value === 'string' && (MESSAGE_KINDS as readonly string[]).includes(value)
}

/** The blanks an owner can use. Written in square brackets because that is how people mark a blank. */
const LEAD_BLANKS = ['first name', 'business name', 'business phone'] as const
const REMINDER_BLANKS = [...LEAD_BLANKS, 'quote link'] as const
const QUOTE_BLANKS = [...REMINDER_BLANKS, 'quote number', 'quote price'] as const
const INVOICE_BLANKS = [...LEAD_BLANKS, 'invoice number', 'amount', 'due date'] as const
export type MessageBlank = (typeof INVOICE_BLANKS)[number] | (typeof QUOTE_BLANKS)[number]
export type MessageValues = Partial<Readonly<Record<MessageBlank, string>>>

export type MessageContent = {
  subject: string
  body: string
  isOn: boolean
  /** Days before or after the event it follows. Null when it goes straight away. */
  waitDays: number | null
}

type MessageDefinition = MessageContent & {
  title: string
  group: 'leads' | 'invoices'
  /** Completes "Goes out …". `waitUnit` completes "N days …". */
  when: string
  waitUnit: string | null
  blanks: readonly MessageBlank[]
}

export const MESSAGES: Readonly<Record<MessageKind, MessageDefinition>> = {
  lead_reply: {
    title: 'Thanks for getting in touch',
    group: 'leads',
    when: 'as soon as someone fills in your quote form',
    waitUnit: null,
    waitDays: null,
    isOn: true,
    blanks: LEAD_BLANKS,
    subject: 'We got your request',
    body: `Hi [first name],

Thanks for asking [business name] for a quote. We have your request and will be in touch soon.

If it can’t wait, call us at [business phone].

[business name]`,
  },
  quote_sent: {
    title: 'Your quote',
    group: 'leads',
    when: 'when you write a quote and press Email it',
    waitUnit: null,
    waitDays: null,
    isOn: true,
    blanks: QUOTE_BLANKS,
    subject: 'Your quote from [business name]',
    body: `Hi [first name],

Here is your quote: [quote price].

See the details and say yes here:
[quote link]

Questions? Reply to this email or call [business phone].

[business name]`,
  },
  quote_reminder_1: {
    title: 'First quote reminder',
    group: 'leads',
    when: 'after you give someone a quote',
    waitUnit: 'days after the quote',
    waitDays: 3,
    isOn: true,
    blanks: REMINDER_BLANKS,
    subject: 'Any questions about your quote?',
    body: `Hi [first name],

I wanted to check that you got our quote and see if you have any questions.

[quote link]

Reply to this email or call [business phone] and we can get you on the schedule.

[business name]`,
  },
  quote_reminder_2: {
    title: 'Last quote reminder',
    group: 'leads',
    when: 'if they still haven’t answered',
    waitUnit: 'days after the quote',
    waitDays: 10,
    isOn: true,
    blanks: REMINDER_BLANKS,
    subject: 'Should we keep your spot?',
    body: `Hi [first name],

We haven’t heard back about your quote, so this is the last reminder we’ll send.

[quote link]

If you’d still like the work done, reply to this email or call [business phone].

[business name]`,
  },
  invoice_due_soon: {
    title: 'Invoice due soon',
    group: 'invoices',
    when: 'before an invoice is due',
    waitUnit: 'days before it is due',
    waitDays: 3,
    isOn: true,
    blanks: INVOICE_BLANKS,
    subject: 'Invoice [invoice number] is due [due date]',
    body: `Hi [first name],

A quick reminder that invoice [invoice number] for [amount] is due [due date].

If you’ve already paid, thank you, and please ignore this.

[business name]
[business phone]`,
  },
  invoice_late_1: {
    title: 'First late reminder',
    group: 'invoices',
    when: 'after an invoice goes past due',
    waitUnit: 'days after it was due',
    waitDays: 3,
    isOn: true,
    blanks: INVOICE_BLANKS,
    subject: 'Invoice [invoice number] is past due',
    body: `Hi [first name],

Invoice [invoice number] for [amount] was due [due date] and we haven’t received payment yet.

If something is wrong with the invoice, call us at [business phone] and we’ll sort it out.

[business name]`,
  },
  invoice_late_2: {
    title: 'Second late reminder',
    group: 'invoices',
    when: 'if it still isn’t paid',
    waitUnit: 'days after it was due',
    waitDays: 14,
    isOn: true,
    blanks: INVOICE_BLANKS,
    subject: 'Second reminder: invoice [invoice number]',
    body: `Hi [first name],

Invoice [invoice number] for [amount] was due [due date] and is still unpaid.

Please send payment, or call [business phone] today so we can work something out.

[business name]`,
  },
  invoice_thanks: {
    title: 'Thanks for paying',
    group: 'invoices',
    when: 'when you mark an invoice paid',
    waitUnit: null,
    waitDays: null,
    isOn: true,
    blanks: INVOICE_BLANKS,
    subject: 'Thank you, we got your payment',
    body: `Hi [first name],

We received your payment of [amount] for invoice [invoice number]. Thank you for your business.

[business name]`,
  },
}

const BLANK = /\[([^[\]\n]{1,40})\]/g

/** Any bracketed words we would not know how to fill in, so a typo is caught on save, not by a customer. */
export function unknownBlanks(kind: MessageKind, text: string): string[] {
  const known = new Set<string>(MESSAGES[kind].blanks)
  return [...text.matchAll(BLANK)].map((match) => match[1] ?? '').filter((name) => !known.has(name.trim().toLowerCase()))
}

/** A blank with no value becomes nothing, rather than reaching a customer as "[amount]", and leaves no gap. */
export function fillBlanks(text: string, values: MessageValues): string {
  return text.replace(BLANK, (_whole, name: string) => values[name.trim().toLowerCase() as MessageBlank] ?? '').replace(/\n{3,}/g, '\n\n')
}

/**
 * The first name to greet someone by. A public form can hold anything, and this text is emailed to
 * whatever address came with it, so only a plain name gets through.
 */
export function greetingName(fullName: string | null): string {
  const first = fullName?.trim().split(/\s+/)[0] ?? ''
  return /^[\p{L}][\p{L}'’-]{0,29}$/u.test(first) ? first : 'there'
}

export const SAMPLE_VALUES: Required<MessageValues> = {
  'first name': 'Denise',
  'business name': 'Your business',
  'business phone': '(612) 555-0188',
  'invoice number': '1042',
  amount: '$240.00',
  'due date': 'Jan 15, 2027',
  'quote number': '1001',
  'quote price': '$45.00 each visit',
  'quote link': 'https://your-link-goes-here',
}
