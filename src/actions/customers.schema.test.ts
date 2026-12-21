// Validation tests for the customer write path (TURF-009).
//
// A Server Action is a public endpoint (ADR-0002), so these are not "does the form work" tests — they
// are the boundary. Every one of them exercises a payload the UI would never send, because a
// hand-made POST can send anything and the parse is the only thing that refuses it.
//
// THE TESTS THAT MATTER MOST ARE THE TWO CROSS-FIELD RULES. Both mirror a database check constraint,
// and the reason for mirroring rather than letting the constraint fire is ADR-0003: a constraint
// violation is an unexpected failure that reaches an error boundary, while these are expected input
// mistakes that belong inline against the field the operator typed in. If the refine were dropped, the
// database would still refuse the write — but the operator would get an error page instead of a
// sentence, which is the difference between a fixable mistake and a dead end.
//
// No session, no database, no request: the schemas are exported separately from the actions for
// exactly this.

import { describe, expect, it } from 'vitest'

import { createCustomerSchema, updateCustomerSchema } from './customers.schema'
import { fieldErrorsFrom } from '@/lib/field-errors'

const VALID_UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'

/** The minimum a create needs: a name. Everything else defaults or stays null. */
function minimal(overrides: Record<string, unknown> = {}) {
  return { name: 'Ridgeline Commons HOA', ...overrides }
}

/** The field errors from a failed parse, in the shape the UI renders. */
function errorsFor(input: Record<string, unknown>): Record<string, string> {
  const parsed = createCustomerSchema.safeParse(input)
  if (parsed.success) throw new Error('Expected the parse to fail, and it succeeded.')
  return fieldErrorsFrom(parsed.error)
}

// ---------------------------------------------------------------------------
// 1. The name — the only required field
// ---------------------------------------------------------------------------

describe('the account name', () => {
  it('accepts a payload carrying nothing but a name', () => {
    // A DOMAIN REQUIREMENT, not leniency: the owner takes a call and needs the account to exist before
    // the address can hang off it. A form demanding terms and a billing address up front gets filled
    // in with guesses.
    const parsed = createCustomerSchema.safeParse(minimal())
    expect(parsed.success).toBe(true)
  })

  it('rejects a missing name', () => {
    expect(errorsFor({}).name).toBe('An account name is required.')
  })

  it('rejects a whitespace-only name', () => {
    // Mirrors `customers_name_not_blank` (`length(btrim(name)) > 0`). Trimmed BEFORE the length check,
    // or "   " would pass the parse and be refused by Postgres as an unreadable constraint error.
    expect(errorsFor(minimal({ name: '   ' })).name).toBe('An account name is required.')
  })

  it('trims a name with surrounding whitespace', () => {
    const parsed = createCustomerSchema.safeParse(minimal({ name: '  Marge Hollen  ' }))
    expect(parsed.success && parsed.data.name).toBe('Marge Hollen')
  })

  it('rejects a name past the column length', () => {
    expect(errorsFor(minimal({ name: 'x'.repeat(201) })).name).toBe('An account name is too long.')
  })

  it('keeps an em dash and other real punctuation', () => {
    // "Larkhaven Township — Public Works" is a real account name. A character whitelist would refuse to
    // save it.
    const parsed = createCustomerSchema.safeParse(
      minimal({ name: 'Larkhaven Township — Public Works' }),
    )
    expect(parsed.success && parsed.data.name).toBe('Larkhaven Township — Public Works')
  })
})

// ---------------------------------------------------------------------------
// 2. The enums, and the null-versus-undefined trap
// ---------------------------------------------------------------------------

describe('the enum fields', () => {
  it('defaults status, type and terms to the column defaults', () => {
    const parsed = createCustomerSchema.safeParse(minimal())
    expect(parsed.success && parsed.data.status).toBe('active')
    expect(parsed.success && parsed.data.type).toBe('residential')
    expect(parsed.success && parsed.data.terms).toBe('due_on_receipt')
  })

  it('treats an explicit null as absent and takes the default', () => {
    // THE TRAP properties.schema.ts records a test catching: `formData.get('status')` returns **null**
    // for an absent key, not undefined. With `.optional()` instead of `.nullish()` this rejects the
    // whole create with a message about a field the operator never saw.
    const parsed = createCustomerSchema.safeParse(
      minimal({ status: null, type: null, terms: null, invoiceDeliveryMethod: null }),
    )
    expect(parsed.success && parsed.data.status).toBe('active')
    expect(parsed.success && parsed.data.type).toBe('residential')
  })

  it('accepts the third status the ticket did not mention', () => {
    // TURF-009's criteria name active and suspended. `inactive` is real, is in the data, and must be
    // settable — closing an account is how its history is kept without continuing to serve it.
    const parsed = createCustomerSchema.safeParse(minimal({ status: 'inactive' }))
    expect(parsed.success && parsed.data.status).toBe('inactive')
  })

  it('accepts the government type', () => {
    const parsed = createCustomerSchema.safeParse(minimal({ type: 'government' }))
    expect(parsed.success && parsed.data.type).toBe('government')
  })

  it('rejects a status outside the enum', () => {
    // The picker offers three options; this is what actually stops a fourth.
    expect(errorsFor(minimal({ status: 'archived' })).status).toBe('Choose the account’s standing.')
  })

  it('rejects a type, term, or delivery method outside its enum', () => {
    expect(errorsFor(minimal({ type: 'nonprofit' })).type).toBeTruthy()
    expect(errorsFor(minimal({ terms: 'net_90' })).terms).toBeTruthy()
    expect(errorsFor(minimal({ invoiceDeliveryMethod: 'fax' })).invoiceDeliveryMethod).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 3. Email — the deliberately loose rule
// ---------------------------------------------------------------------------

describe('the billing email', () => {
  it('treats an empty string as not recorded', () => {
    // '' from an untouched input means "not recorded", a different fact from a value of zero length.
    // The column is nullable and stays null.
    const parsed = createCustomerSchema.safeParse(
      minimal({ billingEmail: '', invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success && parsed.data.billingEmail).toBeNull()
  })

  it('lower-cases the address', () => {
    // An address differing only in case is the same inbox, and two spellings is how one AP address ends
    // up on the books twice.
    const parsed = createCustomerSchema.safeParse(minimal({ billingEmail: 'AP@Example.COM' }))
    expect(parsed.success && parsed.data.billingEmail).toBe('ap@example.com')
  })

  it('rejects a string with no @', () => {
    // Mirrors `customers_billing_email_shape` (`like '%_@_%'`) — the genuine typo this catches.
    expect(errorsFor(minimal({ billingEmail: 'notanemail' })).billingEmail).toContain('@')
  })

  it('rejects an @ with nothing on one side', () => {
    expect(errorsFor(minimal({ billingEmail: '@example.com' })).billingEmail).toBeTruthy()
    expect(errorsFor(minimal({ billingEmail: 'ap@' })).billingEmail).toBeTruthy()
  })

  it('accepts a plus-addressed inbox a stricter regex would refuse', () => {
    // DELIBERATELY LOOSER THAN z.string().email(). A rejected-but-valid address is an account the owner
    // cannot save at all; a malformed one that saves costs a bounced invoice and ten seconds on the
    // edit form. The two failure directions are not symmetric.
    const parsed = createCustomerSchema.safeParse(minimal({ billingEmail: 'ap+turfops@example.com' }))
    expect(parsed.success && parsed.data.billingEmail).toBe('ap+turfops@example.com')
  })

  it('rejects an address past the maximum length', () => {
    expect(
      errorsFor(minimal({ billingEmail: `${'x'.repeat(250)}@example.com` })).billingEmail,
    ).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 4. Phone — stored as typed
// ---------------------------------------------------------------------------

describe('the billing phone', () => {
  it('keeps the punctuation exactly as typed', () => {
    // NOT normalised to digits: "(612) 555-0116" is what the owner reads back over the phone, and the
    // tel: links strip the punctuation at the point of use.
    const parsed = createCustomerSchema.safeParse(minimal({ billingPhone: '(612) 555-0116' }))
    expect(parsed.success && parsed.data.billingPhone).toBe('(612) 555-0116')
  })

  it('treats an empty string as not recorded', () => {
    const parsed = createCustomerSchema.safeParse(minimal({ billingPhone: '' }))
    expect(parsed.success && parsed.data.billingPhone).toBeNull()
  })

  it('accepts a number with an extension or a country code', () => {
    // Things the owner might legitimately type. The rule is "enough digits", not a format.
    expect(createCustomerSchema.safeParse(minimal({ billingPhone: '+1 317 555 0116' })).success).toBe(
      true,
    )
    expect(
      createCustomerSchema.safeParse(minimal({ billingPhone: '(612) 555-0116 x204' })).success,
    ).toBe(true)
  })

  it('rejects too few digits to be a phone number', () => {
    expect(errorsFor(minimal({ billingPhone: '555' })).billingPhone).toBeTruthy()
  })

  it('rejects more digits than E.164 permits', () => {
    expect(errorsFor(minimal({ billingPhone: '1'.repeat(16) })).billingPhone).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 5. The billing address
// ---------------------------------------------------------------------------

describe('the billing address', () => {
  it('is optional in every part', () => {
    // Most residential customers are billed at the property we service, which is why the columns are
    // nullable. Nothing here nags about it.
    const parsed = createCustomerSchema.safeParse(minimal())
    expect(parsed.success && parsed.data.billingAddressLine1).toBeNull()
    expect(parsed.success && parsed.data.billingCity).toBeNull()
    expect(parsed.success && parsed.data.billingState).toBeNull()
    expect(parsed.success && parsed.data.billingPostalCode).toBeNull()
  })

  it('upper-cases a state code so "in" and "IN" are one state', () => {
    const parsed = createCustomerSchema.safeParse(minimal({ billingState: 'in' }))
    expect(parsed.success && parsed.data.billingState).toBe('IN')
  })

  it('rejects a state that is not two letters', () => {
    expect(errorsFor(minimal({ billingState: 'Indiana' })).billingState).toContain('two-letter')
    expect(errorsFor(minimal({ billingState: 'I' })).billingState).toBeTruthy()
    expect(errorsFor(minimal({ billingState: '12' })).billingState).toBeTruthy()
  })

  it('accepts a five-digit ZIP and a ZIP+4', () => {
    expect(
      createCustomerSchema.safeParse(minimal({ billingPostalCode: '46038' })).success,
    ).toBe(true)
    const plus4 = createCustomerSchema.safeParse(minimal({ billingPostalCode: '46038-1234' }))
    // Stored as typed, including the +4, because the hyphenated form is what appears on mail.
    expect(plus4.success && plus4.data.billingPostalCode).toBe('46038-1234')
  })

  it('rejects a malformed ZIP', () => {
    expect(errorsFor(minimal({ billingPostalCode: '4603' })).billingPostalCode).toBeTruthy()
    expect(errorsFor(minimal({ billingPostalCode: '46038-12' })).billingPostalCode).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 6. Customer since — a calendar date, never an instant
// ---------------------------------------------------------------------------

describe('customer since', () => {
  it('accepts a YYYY-MM-DD date and passes it through as a string', () => {
    // NOT coerced to a Date: coercion introduces a timezone the string never had, and an account won on
    // the 1st would land in the previous month for anyone west of UTC.
    const parsed = createCustomerSchema.safeParse(minimal({ customerSince: '2021-04-12' }))
    expect(parsed.success && parsed.data.customerSince).toBe('2021-04-12')
  })

  it('treats an empty string as not recorded', () => {
    const parsed = createCustomerSchema.safeParse(minimal({ customerSince: '' }))
    expect(parsed.success && parsed.data.customerSince).toBeNull()
  })

  it('rejects a date that does not exist', () => {
    // `Date` does not reject an unreal date, it ROLLS OVER — so without the round-trip check a typo
    // would silently file the account in the wrong month.
    expect(errorsFor(minimal({ customerSince: '2026-02-30' })).customerSince).toBe(
      'That date does not exist.',
    )
    expect(errorsFor(minimal({ customerSince: '2026-13-01' })).customerSince).toBeTruthy()
  })

  it('rejects a date in another format', () => {
    expect(errorsFor(minimal({ customerSince: '04/12/2021' })).customerSince).toContain('YYYY-MM-DD')
  })
})

// ---------------------------------------------------------------------------
// 7. THE CROSS-FIELD RULES — the two tests that matter most
// ---------------------------------------------------------------------------

describe('emailed invoices require an email address', () => {
  // Mirrors `customers_email_delivery_requires_email`. This is the exact failure ADR-0003 names as the
  // one worth designing against: an invoice that looks sent and was not.

  it('refuses email delivery with no billing email', () => {
    const errors = errorsFor(minimal({ invoiceDeliveryMethod: 'email', billingEmail: '' }))
    expect(errors.billingEmail).toContain('need an email address')
  })

  it('resolves an ABSENT delivery method to post when there is no email, rather than refusing', () => {
    // A DEFECT IN THE COLUMN DEFAULTS, worked around in the schema — see the long note on
    // `invoiceDeliveryField`. `invoice_delivery_method` defaults to 'email' and
    // `customers_email_delivery_requires_email` forbids that with a null address, so mirroring the
    // column default would make `insert into customers (name) values (...)` — the name-only create this
    // whole form rests on — a constraint violation and therefore an ERROR PAGE under ADR-0003.
    //
    // Verified against the live database: that insert genuinely fails.
    const parsed = createCustomerSchema.safeParse(minimal())
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.invoiceDeliveryMethod).toBe('mail')
  })

  it('treats the create form’s empty first option as "decide from the contact details"', () => {
    // `''` is what the create form's first option actually SENDS, and it is not an enum member — so
    // without an explicit branch the parse rejects it and the name-only create fails with a message
    // about a field the operator deliberately left on "follow the contact details". An e2e caught
    // exactly that.
    const withoutEmail = createCustomerSchema.safeParse(minimal({ invoiceDeliveryMethod: '' }))
    expect(withoutEmail.success).toBe(true)
    expect(withoutEmail.success && withoutEmail.data.invoiceDeliveryMethod).toBe('mail')

    const withEmail = createCustomerSchema.safeParse(
      minimal({ invoiceDeliveryMethod: '', billingEmail: 'ap@example.com' }),
    )
    expect(withEmail.success && withEmail.data.invoiceDeliveryMethod).toBe('email')
  })

  it('resolves an absent delivery method to email once an address is present', () => {
    // The intent behind the column default ("most accounts are emailed"), reached without the illegal
    // intermediate state.
    const parsed = createCustomerSchema.safeParse(minimal({ billingEmail: 'ap@example.com' }))
    expect(parsed.success && parsed.data.invoiceDeliveryMethod).toBe('email')
  })

  it('never resolves an absent delivery method to an illegal combination', () => {
    // The invariant, stated directly: whatever this schema outputs must be a row Postgres will accept.
    for (const billingEmail of ['', 'ap@example.com']) {
      const parsed = createCustomerSchema.safeParse(minimal({ billingEmail }))
      expect(parsed.success).toBe(true)
      if (parsed.success && parsed.data.invoiceDeliveryMethod === 'email') {
        expect(parsed.data.billingEmail).not.toBeNull()
      }
    }
  })

  it('keeps an explicit choice untouched rather than second-guessing it', () => {
    // An operator who chose "Posted" while having an email on file meant it — a resolver that
    // "corrected" that to email would silently change how a customer is billed.
    const parsed = createCustomerSchema.safeParse(
      minimal({ billingEmail: 'ap@example.com', invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success && parsed.data.invoiceDeliveryMethod).toBe('mail')
  })

  it('reports the error against the email field, not the delivery picker', () => {
    // The operator's intent is almost always "email them"; the missing piece is the address. Pointing
    // at the picker would tell them to change the thing they meant.
    const errors = errorsFor(minimal({ invoiceDeliveryMethod: 'email' }))
    expect(errors.billingEmail).toBeTruthy()
    expect(errors.invoiceDeliveryMethod).toBeUndefined()
  })

  it('allows mail or QuickBooks delivery with no email', () => {
    // Harlan Boyce is billed by post and Larkhaven Dental through QuickBooks. Neither needs an address.
    expect(
      createCustomerSchema.safeParse(minimal({ invoiceDeliveryMethod: 'mail' })).success,
    ).toBe(true)
    expect(
      createCustomerSchema.safeParse(minimal({ invoiceDeliveryMethod: 'quickbooks' })).success,
    ).toBe(true)
  })

  it('allows email delivery once an address is present', () => {
    expect(
      createCustomerSchema.safeParse(
        minimal({ invoiceDeliveryMethod: 'email', billingEmail: 'ap@example.com' }),
      ).success,
    ).toBe(true)
  })
})

describe('only a commercial or government account can be tax exempt', () => {
  // Mirrors `customers_tax_exempt_requires_org_type`. A certificate on a residential account would
  // wrongly ZERO THE TAX on their invoices — a real billing error, not a tidiness rule.

  it('refuses a certificate on a residential account', () => {
    const errors = errorsFor(
      minimal({
        type: 'residential',
        taxExemptCertificate: 'IN-ST-105-0042871',
        invoiceDeliveryMethod: 'mail',
      }),
    )
    expect(errors.taxExemptCertificate).toContain('commercial or government')
  })

  it('refuses a certificate when the type defaults to residential', () => {
    // Same trap as the delivery default: a payload that omits `type` still lands on residential.
    const errors = errorsFor(
      minimal({ taxExemptCertificate: 'IN-ST-105', invoiceDeliveryMethod: 'mail' }),
    )
    expect(errors.taxExemptCertificate).toBeTruthy()
  })

  it('allows a certificate on a commercial account', () => {
    expect(
      createCustomerSchema.safeParse(
        minimal({
          type: 'commercial',
          taxExemptCertificate: 'IN-ST-105-0042871',
          invoiceDeliveryMethod: 'mail',
        }),
      ).success,
    ).toBe(true)
  })

  it('allows a certificate on a government account', () => {
    // Larkhaven Township — Public Works, the row this rule exists for.
    expect(
      createCustomerSchema.safeParse(
        minimal({
          type: 'government',
          taxExemptCertificate: 'IN-ST-105-0042871',
          billingEmail: 'ap@example.com',
        }),
      ).success,
    ).toBe(true)
  })

  it('allows a residential account with no certificate', () => {
    expect(
      createCustomerSchema.safeParse(
        minimal({ type: 'residential', taxExemptCertificate: '', invoiceDeliveryMethod: 'mail' }),
      ).success,
    ).toBe(true)
  })

  it('lets a commercial account be switched to residential when the certificate is cleared', () => {
    // The form sends an empty hidden certificate field when the type is not an org type, precisely so
    // this save is possible rather than being blocked by a value the operator can no longer see.
    const parsed = createCustomerSchema.safeParse(
      minimal({ type: 'residential', taxExemptCertificate: '', invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success && parsed.data.taxExemptCertificate).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 8. The edit schema
// ---------------------------------------------------------------------------

describe('updateCustomerSchema', () => {
  it('requires a valid uuid', () => {
    // Re-parsed rather than trusted from the hidden input, because a Server Action is a public URL and
    // a hidden field is exactly as trustworthy as a query parameter.
    const parsed = updateCustomerSchema.safeParse(
      minimal({ id: 'not-a-uuid', invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(fieldErrorsFrom(parsed.error).id).toBe('The customer is not a valid id.')
    }
  })

  it('rejects a missing id', () => {
    const parsed = updateCustomerSchema.safeParse(minimal({ invoiceDeliveryMethod: 'mail' }))
    expect(parsed.success).toBe(false)
  })

  it('accepts a valid edit and carries the id through', () => {
    const parsed = updateCustomerSchema.safeParse(
      minimal({ id: VALID_UUID, invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success && parsed.data.id).toBe(VALID_UUID)
  })

  it('applies the same cross-field rules as create, so neither path is the lenient one', () => {
    const parsed = updateCustomerSchema.safeParse(
      minimal({ id: VALID_UUID, invoiceDeliveryMethod: 'email', billingEmail: '' }),
    )
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(fieldErrorsFrom(parsed.error).billingEmail).toBeTruthy()
    }
  })

  it('permits suspending an account', () => {
    // The highest-consequence write in Slice 1: the field screen hard-blocks work at a suspended
    // account's properties.
    const parsed = updateCustomerSchema.safeParse(
      minimal({ id: VALID_UUID, status: 'suspended', invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success && parsed.data.status).toBe('suspended')
  })

  it('permits reinstating a suspended account in one save', () => {
    // Why status is a plain picker rather than a one-way "Suspend" button: an account that has paid must
    // be un-suspendable by whoever took the payment.
    const parsed = updateCustomerSchema.safeParse(
      minimal({ id: VALID_UUID, status: 'active', invoiceDeliveryMethod: 'mail' }),
    )
    expect(parsed.success && parsed.data.status).toBe('active')
  })
})

// ---------------------------------------------------------------------------
// 9. One message per field
// ---------------------------------------------------------------------------

describe('fieldErrorsFrom over this schema', () => {
  it('gives at most one message per field so the form is not a wall of text', () => {
    const errors = errorsFor({
      name: '',
      billingState: 'Indiana',
      billingPostalCode: 'nope',
      customerSince: 'nope',
    })
    for (const message of Object.values(errors)) {
      expect(typeof message).toBe('string')
    }
    expect(errors.name).toBeTruthy()
    expect(errors.billingState).toBeTruthy()
    expect(errors.billingPostalCode).toBeTruthy()
  })

  it('files a cross-field failure against a real field, never `_form`', () => {
    // Both refines set an explicit `path`, so each message renders inline against the input the
    // operator has to change rather than in the shared banner.
    const errors = errorsFor(minimal({ invoiceDeliveryMethod: 'email' }))
    expect(errors._form).toBeUndefined()
    expect(errors.billingEmail).toBeTruthy()
  })
})
