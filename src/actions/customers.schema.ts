import { z } from 'zod'

import {
  CUSTOMER_STATUSES,
  CUSTOMER_TYPES,
  INVOICE_DELIVERY_METHODS,
  PAYMENT_TERMS,
} from '@/components/office/customer-list-view-model'

// Zod schemas for the customer write path, colocated with the actions that parse them (TURF-009).
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002): every argument arrives from a
// hostile caller, including the ones the UI "would only ever" send. The status picker offers three
// options and the parse below is what actually stops a fourth.
//
// The schemas are exported separately from the actions so a test can exercise every validation
// failure without a session, a database, or a request.
//
// THERE IS NO MONEY IN THIS FILE, and that is a fact about the table rather than an omission:
// `customers` carries payment TERMS and an invoice delivery method, which are not amounts. No
// `dollarsToMicros`, no `formatMicros`, no rate. If a money column ever lands on a customer it gets
// a `*Micros` name and goes through src/lib/money.ts (ADR-0005).
//
// THREE DATABASE CHECK CONSTRAINTS ARE MIRRORED HERE, and the reason for mirroring rather than
// letting the constraint fire is ADR-0003: a constraint violation is an unexpected failure that
// reaches an error boundary, while these are expected input mistakes that belong inline against the
// field the operator typed in.
//
//   customers_name_not_blank                 → `requiredText` trims before the length check
//   customers_billing_email_shape            → `optionalEmail`
//   customers_email_delivery_requires_email  → the cross-field refine below
//   customers_tax_exempt_requires_org_type   → the cross-field refine below

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const uuidField = (label: string) =>
  z
    .string({ message: `${label} is required.` })
    .trim()
    .regex(UUID, `${label} is not a valid id.`)

/** A trimmed, non-empty string. Trimmed BEFORE the length check, because "   " is a blank account
 *  name that `customers_name_not_blank` would reject with an unreadable constraint error. */
export const requiredText = (label: string, max = 200) =>
  z
    .string({ message: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} is too long.`)

/** Optional free text. '' from an untouched input means "not recorded", which is a different fact
 *  from a value of zero length — the column is nullable and stays null. */
export const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max, 'That value is too long.')
    .transform((value) => (value === '' ? null : value))
    .nullish()
    .transform((value) => value ?? null)

/**
 * AN EMAIL ADDRESS, VALIDATED NO MORE STRICTLY THAN THE DATABASE DOES.
 *
 * `customers_billing_email_shape` is `like '%_@_%'` — something, an @, something. This mirrors that
 * and deliberately stops there rather than reaching for `z.string().email()`.
 *
 * WHY THE LOOSER RULE IS THE CORRECT ONE HERE: this is a BILLING email typed by the owner from a
 * business card or an invoice, and the cost of the two failure directions is not symmetric. A
 * rejected-but-valid address is an account the owner cannot save at all — and real addresses do
 * violate the common regexes (a trailing-dot FQDN, a long new TLD, a plus-addressed AP inbox like
 * `ap+turfops@example.com`). A malformed address that gets saved costs one bounced invoice and is
 * fixable in ten seconds on the edit form. So the shape check catches the genuine typo — a missing
 * @, a bare name — and nothing beyond it pretends to know what a deliverable address looks like.
 *
 * Lower-cased, because an address that differs only in case is the same inbox, and two spellings of
 * one AP address is how "ap@example.com" ends up on the books twice.
 */
export const optionalEmail = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (value.length > 254) {
      context.addIssue({ code: 'custom', message: 'That email address is too long.' })
      return z.NEVER
    }
    // Mirrors `customers_billing_email_shape`: at least one character either side of a single @.
    if (!/^[^@\s]+@[^@\s]+$/.test(value)) {
      context.addIssue({
        code: 'custom',
        message: 'That does not look like an email address — it needs an @ with text either side.',
      })
      return z.NEVER
    }
    return value.toLowerCase()
  })

/**
 * A PHONE NUMBER, STORED AS TYPED.
 *
 * DELIBERATELY NOT NORMALISED TO E.164 or to bare digits, and this is a judgement call rather than
 * laziness. The seeded rows are "(612) 555-0116" and that formatting is what the owner reads back
 * over the phone; stripping it to "3175550116" makes a ten-digit run he has to parse by eye. The
 * `tel:` links that consume this strip the punctuation at the point of use
 * (src/components/office/contact-panel.tsx already does exactly that), so the display form and the
 * dialable form are both available from one stored string.
 *
 * The rule is therefore "enough digits to be a phone number", not a format. An extension, a country
 * code, or "cell:" as a prefix are all things the owner might legitimately type.
 */
export const optionalPhone = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (value.length > 40) {
      context.addIssue({ code: 'custom', message: 'That phone number is too long.' })
      return z.NEVER
    }
    const digits = value.replace(/\D/g, '')
    // Seven is a local number without an area code, which is still a number somebody wrote down.
    // Fifteen is E.164's maximum, so anything longer is a typo rather than an international number.
    if (digits.length < 7 || digits.length > 15) {
      context.addIssue({
        code: 'custom',
        message: 'That does not look like a phone number — check the digits.',
      })
      return z.NEVER
    }
    return value
  })

/**
 * A US STATE as its two-letter postal abbreviation, OR nothing.
 *
 * Same reasoning as `stateField` in properties.schema.ts — not a 50-member enum, because territories
 * and DC are real billing addresses and a closed list would reject a legitimate one with no way
 * forward. Optional here where it is required there: a property must have an address, a customer's
 * BILLING address is nullable because most residential customers are billed at the property we
 * service (the schema says so at the column).
 */
export const optionalState = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    const upper = value.toUpperCase()
    if (!/^[A-Z]{2}$/.test(upper)) {
      context.addIssue({
        code: 'custom',
        message: 'Use the two-letter state code — IN, OH, MI.',
      })
      return z.NEVER
    }
    return upper
  })

/** A US ZIP, five digits or ZIP+4, or nothing. Stored as typed including the +4, because the
 *  hyphenated form is what appears on mail. Same rule as the property form. */
export const optionalPostalCode = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (!/^\d{5}(-\d{4})?$/.test(value)) {
      context.addIssue({ code: 'custom', message: 'Use a five-digit ZIP, or ZIP+4.' })
      return z.NEVER
    }
    return value
  })

/**
 * A Postgres `date` column, as 'YYYY-MM-DD'. NOT `z.coerce.date()`: coercing to a JS Date
 * introduces a timezone the string never had, and an account won on the 1st would land in the
 * previous month for anyone west of UTC (docs/standards.md § Money and time).
 *
 * `customer_since` answers "April 2021", never 14:05Z — which is why the column is a `date`.
 */
export const optionalCalendarDate = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      context.addIssue({ code: 'custom', message: 'Use a date in YYYY-MM-DD form.' })
      return z.NEVER
    }
    // Rejects 2026-02-30 and 2026-13-01, which the regex happily accepts — `Date` does not reject an
    // unreal date, it ROLLS OVER, so a typo would file the account in the wrong month. Compared back
    // as a string so the check is purely structural and no local timezone is consulted.
    const parsed = new Date(`${value}T00:00:00Z`)
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      context.addIssue({ code: 'custom', message: 'That date does not exist.' })
      return z.NEVER
    }
    return value
  })

// ---------------------------------------------------------------------------
// The customer
// ---------------------------------------------------------------------------

// The enums restate the view model's arrays rather than importing the Drizzle enum, because `@/db/*`
// is off-limits from here by the layering rule (ADR-0001) and a Zod enum needs a runtime array. That
// duplication is checked, not trusted: customers.test.ts asserts each array against its pgEnum's
// `enumValues`, in order.
//
// `.nullish()` ON EVERY ENUM, NOT `.optional()`, and properties.schema.ts records why a test caught
// the difference: `formData.get('status')` returns **null** for an absent key rather than undefined,
// so `.optional()` would reject the whole create with a message about a field the operator never
// saw. Each defaults to its column default.
const statusField = z
  .enum(CUSTOMER_STATUSES, { message: 'Choose the account’s standing.' })
  .nullish()
  .transform((value) => value ?? 'active')

const typeField = z
  .enum(CUSTOMER_TYPES, { message: 'Choose what kind of account this is.' })
  .nullish()
  .transform((value) => value ?? 'residential')

const termsField = z
  .enum(PAYMENT_TERMS, { message: 'Choose the payment terms.' })
  .nullish()
  .transform((value) => value ?? 'due_on_receipt')

/**
 * HOW INVOICES REACH THEM — AND THE ONE FIELD THAT DOES *NOT* GET A FIELD-LEVEL DEFAULT.
 *
 * A DEFECT IN THE COLUMN DEFAULTS, verified against the live database and worked around here rather
 * than in the schema (which belongs to `bedrock`). `invoice_delivery_method` defaults to `'email'` and
 * `customers_email_delivery_requires_email` forbids exactly that combination when `billing_email` is
 * null, so the two column definitions contradict each other:
 *
 *     insert into customers (name) values ('ZZ Probe');
 *     ERROR: new row for relation "customers" violates check constraint
 *            "customers_email_delivery_requires_email"
 *
 * A name-only insert — which this ticket's whole "the name is the only required field" design rests
 * on — is refused by Postgres. Mirroring the column default here with `?? 'email'` would therefore
 * make every minimal create fail, and fail as an ERROR PAGE rather than a field message, because a
 * constraint violation is an unexpected failure under ADR-0003.
 *
 * So the default is RESOLVED FROM THE PAYLOAD instead of assumed: an explicit choice always wins, and
 * an absent one becomes `email` when an address was given and `mail` when it was not. That is the
 * intent behind the column default ("most accounts are emailed") without the illegal state, and it
 * keeps an explicit `email` with no address as a refusable input mistake — see the refine below, which
 * only fires when the operator actually chose email.
 *
 * Left `null` at this stage on purpose: the refine has to be able to tell "absent" from "chosen", and
 * a field-level default would erase that distinction before it could.
 */
// `''` IS A FIRST-CLASS ANSWER, and it is what the create form's first option sends: "follow the
// contact details". Mapped to null here — the same "absent" state as a missing key — so the resolver
// below decides. Handled before the enum sees it, because `''` is not a member and `.nullish()` does
// not cover it.
const invoiceDeliveryField = z
  .union([
    z.literal('').transform(() => null),
    z.enum(INVOICE_DELIVERY_METHODS, { message: 'Choose how invoices reach them.' }),
  ])
  .nullish()
  .transform((value) => value ?? null)

const customerFields = {
  // The BILLING entity's name (docs/domain-rules.md §5) — "Ridgeline Commons HOA", not an address.
  // The only genuinely required field on the form: an account with no name cannot appear on an
  // invoice, and `customers_name_not_blank` says so at the column.
  name: requiredText('An account name', 200),

  status: statusField,
  type: typeField,

  // The person we actually call. Null is ordinary on a residential account billed to itself — six
  // of the ten seeded accounts have the contact name equal to the account name — so the form does
  // not require it and does not nag when it is absent.
  billingContactName: optionalText(200),
  billingEmail: optionalEmail,
  billingPhone: optionalPhone,

  // Billing address, separate from every property address and every part of it nullable: most
  // residential customers are billed at the property we service.
  billingAddressLine1: optionalText(200),
  billingAddressLine2: optionalText(200),
  billingCity: optionalText(120),
  billingState: optionalState,
  billingPostalCode: optionalPostalCode,

  terms: termsField,
  invoiceDeliveryMethod: invoiceDeliveryField,
  customerSince: optionalCalendarDate,

  // A certificate number that has to be reproducible on an invoice years later, which is why it is
  // a column rather than a note. Restricted to org types by the refine below.
  taxExemptCertificate: optionalText(120),
}

/** What the refine and the resolver below both need to see. */
type CustomerPayload = {
  type: (typeof CUSTOMER_TYPES)[number]
  billingEmail: string | null
  /** Null means "the caller did not choose" — see the note on `invoiceDeliveryField`. */
  invoiceDeliveryMethod: (typeof INVOICE_DELIVERY_METHODS)[number] | null
  taxExemptCertificate: string | null
}

/**
 * CROSS-FIELD RULES THEN THE DELIVERY DEFAULT, applied to both create and edit so neither path can be
 * the lenient one.
 *
 * Each rule mirrors a database check. Both are cases where a field-level schema cannot decide, because
 * the answer depends on a second field on the same payload.
 *
 * ORDER MATTERS: the refine runs BEFORE the delivery method is resolved, because it has to be able to
 * tell an explicit `email` (a refusable mistake) from an absent one (the ordinary case). Resolving the
 * default first would erase that distinction and reject every name-only create.
 */
function withCrossFieldRules<T extends z.ZodType<CustomerPayload>>(schema: T) {
  return schema
    .superRefine((value, context) => {
      const customer = value

      // Mirrors `customers_email_delivery_requires_email`. This is the exact failure ADR-0003 names as
      // the one worth designing against: an invoice that looks sent and was not. Reported against the
      // EMAIL field rather than the delivery picker, because the operator's intent is almost always
      // "email them" and the missing piece is the address.
      //
      // FIRES ONLY ON AN EXPLICIT `email`, never on an absent value. An absent choice is resolved
      // below to `mail` when there is no address, which is what keeps a name-only create legal;
      // choosing email and leaving the address blank is the real mistake, and it is the only thing
      // refused here.
      if (customer.invoiceDeliveryMethod === 'email' && customer.billingEmail === null) {
        context.addIssue({
          code: 'custom',
          path: ['billingEmail'],
          message:
            'Emailed invoices need an email address — add one, or change how invoices reach them.',
        })
      }

      // Mirrors `customers_tax_exempt_requires_org_type`. A certificate on a residential account is a
      // data-entry mistake, and it would wrongly zero the tax on their invoices — a real billing
      // error, not a tidiness rule, which is why it is refused rather than ignored.
      if (
        customer.taxExemptCertificate !== null &&
        customer.type !== 'commercial' &&
        customer.type !== 'government'
      ) {
        context.addIssue({
          code: 'custom',
          path: ['taxExemptCertificate'],
          message:
            'Only a commercial or government account can be tax exempt. Clear the certificate, or change the account type.',
        })
      }
    })
    .transform((value) => ({
      ...value,
      // THE DEFAULT THAT CANNOT BE A COLUMN DEFAULT. `email` when we have an address, `mail` when we do
      // not — the intent behind the column's own default without the state its check constraint
      // forbids. An explicit choice has already survived to here untouched.
      invoiceDeliveryMethod:
        value.invoiceDeliveryMethod ?? (value.billingEmail === null ? 'mail' : 'email'),
    }))
}

export const createCustomerSchema = withCrossFieldRules(z.object(customerFields))

/** Edit carries the id. Re-parsed as a uuid rather than trusted from the hidden input, because a
 *  Server Action is a public URL and the hidden field is exactly as trustworthy as a query
 *  parameter. */
export const updateCustomerSchema = withCrossFieldRules(
  z.object({ id: uuidField('The customer'), ...customerFields }),
)

export type CreateCustomerInput = z.output<typeof createCustomerSchema>
export type UpdateCustomerInput = z.output<typeof updateCustomerSchema>

// One Zod-error translation for every action file, lifted to src/lib once a third action file needed
// it. Re-exported here so every action keeps importing its schema module and nothing else.
export { fieldErrorsFrom } from '@/lib/field-errors'
