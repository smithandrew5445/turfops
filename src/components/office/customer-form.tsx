'use client'

// 'use client' IS JUSTIFIED, AND IT IS NOT WHAT MAKES THE FORM WORK.
//
// Required justification per docs/standards.md § React and Next.js. Three things need a client
// boundary and none of them is load-bearing for submitting:
//
//   useActionState — holds the failure Result across attempts so each field error renders inline
//                    against the input that caused it, and preserves every typed value.
//   useFormStatus  — drives the disable-on-submit and the visible pending label.
//   useState(type) — shows the tax-exemption field only for a commercial or government account.
//                    Progressive polish, see below.
//
// WITHOUT JAVASCRIPT THIS FORM STILL SUBMITS. `<form action={serverAction}>` is a native form POST
// through Next's progressive-enhancement path (ADR-0002). The hooks degrade to "no inline errors, no
// pending state", and the type-dependent certificate field degrades to ALWAYS VISIBLE — the safe
// direction, because a hidden required input is unfillable while a visible irrelevant one is merely
// ignored, and the Zod cross-field rule rejects a certificate on a residential account either way.
//
// EVERY VALIDATION HERE IS A CONVENIENCE. The authority is `createCustomerSchema` /
// `updateCustomerSchema` on the server, because a Server Action is a public URL and a narrowed
// dropdown protects nothing.

import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitCustomerForm, type CustomerFormState } from '@/actions/customers'
import { Button, LinkButton } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import {
  CUSTOMER_STATUSES,
  CUSTOMER_STATUS_LABEL,
  CUSTOMER_STATUS_MEANING,
  CUSTOMER_TYPES,
  CUSTOMER_TYPE_LABEL,
  INVOICE_DELIVERY_METHODS,
  INVOICE_DELIVERY_LABEL,
  PAYMENT_TERMS,
  PAYMENT_TERMS_LABEL,
  type CustomerFormValues,
  type CustomerStatus,
  type CustomerType,
} from './customer-list-view-model'

const ERROR_REGION_ID = 'customer-form-error'

const EMPTY: CustomerFormState = {}

/** Only these two account types may carry a tax-exemption certificate — mirrors
 *  `customers_tax_exempt_requires_org_type` and the schema's cross-field refine. */
function canBeTaxExempt(type: CustomerType): boolean {
  return type === 'commercial' || type === 'government'
}

function SelectField({
  id,
  name,
  label,
  hint,
  defaultValue,
  value,
  onChange,
  isInvalid,
  describedBy,
  children,
}: {
  id: string
  name: string
  label: string
  hint?: string
  defaultValue?: string
  value?: string
  onChange?: (next: string) => void
  isInvalid?: boolean
  describedBy?: string
  children: React.ReactNode
}) {
  const hintId = hint ? `${id}-hint` : undefined
  const described = [hintId, describedBy].filter(Boolean).join(' ') || undefined
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      <select
        id={id}
        name={name}
        // Controlled only when the caller passes `value` — the two type/status pickers drive
        // conditional UI, and every other select is uncontrolled with a defaultValue so it needs no
        // client state at all.
        {...(value !== undefined ? { value } : { defaultValue })}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        aria-invalid={isInvalid || undefined}
        aria-describedby={described}
        className={`min-h-touch w-full rounded-sm border-2 bg-surface px-3 text-base text-ink ${
          isInvalid ? 'border-danger' : 'border-hairline-strong'
        }`}
      >
        {children}
      </select>
    </div>
  )
}

/** A field-level error message. Rendered beside its input and pointed at by aria-describedby, so it
 *  is announced when the control is reached rather than only visible. */
function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

function SubmitButton({ isEdit }: { isEdit: boolean }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="lg" disabled={pending}>
      {pending ? 'Saving…' : isEdit ? 'Save changes' : 'Open the account'}
    </Button>
  )
}

export function CustomerForm({ customer }: { customer: CustomerFormValues | null }) {
  const isEdit = customer !== null

  // The Server Action is passed STRAIGHT to useActionState — no client-side wrapper that reads
  // FormData, because a wrapper is exactly what would stop working with JS disabled. Next's
  // progressive-enhancement path posts this form natively to the same action.
  const [state, formAction] = useActionState(submitCustomerForm, EMPTY)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}

  const [type, setType] = useState<CustomerType>(customer?.type ?? 'residential')
  const [status, setStatus] = useState<CustomerStatus>(customer?.status ?? 'active')

  return (
    <form action={formAction} noValidate className="mt-6 max-w-2xl space-y-6">
      {/*
        THE ERROR REGION IS ALWAYS IN THE DOM, and that is deliberate. A live region inserted at the
        same moment its text appears is frequently not announced at all — the screen reader has
        nothing to observe changing. An empty container that later fills is announced reliably.
      */}
      <div id={ERROR_REGION_ID} role="alert" aria-live="assertive">
        {error ? (
          <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
            {error.message}
          </p>
        ) : null}
      </div>

      {/* The id rides as a hidden field rather than being closed over, so the action receives it
          through the same FormData whether the bundle has loaded or not. It is client-supplied input
          and is trusted exactly as little as a query parameter — `updateCustomerSchema` re-parses it
          as a uuid and `updateCustomer` re-authorizes. */}
      {isEdit ? <input type="hidden" name="id" value={customer.id} /> : null}

      {/*
        THE ACCOUNT NAME IS THE BILLING ENTITY'S NAME, and the hint says so because this is the field
        the whole §5 distinction turns on. An operator who types "1418 Kestrel Ridge Ln" here has created an
        account named after one of its addresses, and the HOA's other two properties will never look
        like they belong to it.
      */}
      <TextField
        id="customer-name"
        name="name"
        label="Account name"
        hint="Who the invoice is addressed to — “Ridgeline Commons HOA”, or a homeowner’s name. Not a street address: one account can have many properties."
        required
        maxLength={200}
        defaultValue={customer?.name ?? ''}
        describedBy={fields.name ? 'customer-name-error' : undefined}
        isInvalid={fields.name !== undefined}
      />
      <FieldError id="customer-name-error" message={fields.name} />

      <SelectField
        id="customer-type"
        name="type"
        label="Kind of account"
        // `government` is not decoration: it drives sales-tax exemption and slower terms, which is
        // why it is its own enum member rather than a flavour of commercial.
        hint="Government is separate from commercial because it is usually tax exempt and pays on longer terms."
        value={type}
        onChange={(next) => {
          // Safe by construction: every <option> value below comes from CUSTOMER_TYPES, and the
          // server re-parses the value regardless.
          const match = CUSTOMER_TYPES.find((candidate) => candidate === next)
          if (match !== undefined) setType(match)
        }}
        isInvalid={fields.type !== undefined}
        describedBy={fields.type ? 'customer-type-error' : undefined}
      >
        {CUSTOMER_TYPES.map((candidate) => (
          <option key={candidate} value={candidate}>
            {CUSTOMER_TYPE_LABEL[candidate]}
          </option>
        ))}
      </SelectField>
      <FieldError id="customer-type-error" message={fields.type} />

      {/*
        STANDING — THE HIGHEST-CONSEQUENCE CONTROL ON THIS FORM, which is why it carries a live
        sentence rather than only a label.

        Suspending is the lever that stops a crew doing unpaid work: the field screen hard-blocks work
        at a suspended account's properties (domain-rules §5). And "Closed" is NOT a paler suspension
        — it is an account we no longer serve whose history we keep on purpose. The sentence below
        changes with the selection so the operator reads the consequence at the moment of choosing,
        not after saving.

        A PLAIN PICKER RATHER THAN A ONE-WAY "SUSPEND" BUTTON, deliberately: an account that has paid
        must be reinstatable in one save by whoever took the payment.
      */}
      <div className="space-y-1.5">
        <SelectField
          id="customer-status"
          name="status"
          label="Standing"
          value={status}
          onChange={(next) => {
            const match = CUSTOMER_STATUSES.find((candidate) => candidate === next)
            if (match !== undefined) setStatus(match)
          }}
          isInvalid={fields.status !== undefined}
          describedBy="customer-status-meaning"
        >
          {CUSTOMER_STATUSES.map((candidate) => (
            <option key={candidate} value={candidate}>
              {CUSTOMER_STATUS_LABEL[candidate]}
            </option>
          ))}
        </SelectField>
        <p
          id="customer-status-meaning"
          // `status`, not `alert`: this is descriptive text that changes with a selection, so it
          // should be announced politely rather than interrupting.
          role="status"
          className={`text-sm ${status === 'suspended' ? 'font-medium text-danger-ink' : 'text-ink-muted'}`}
        >
          {CUSTOMER_STATUS_MEANING[status]}
        </p>
        <FieldError id="customer-status-error" message={fields.status} />
      </div>

      <fieldset className="space-y-4 rounded-md border border-hairline px-4 py-4">
        <legend className="px-1 font-display text-sm font-bold text-ink">Who we contact</legend>
        <p className="text-sm text-ink-muted">
          All optional. On a residential account this is usually the same person the account is named
          after, so leaving it blank is normal rather than incomplete.
        </p>

        <TextField
          id="customer-contact"
          name="billingContactName"
          label="Billing contact"
          hint="The person who handles the invoice — “Gail Sturdivant, Property Manager”, or “Accounts Payable”."
          maxLength={200}
          defaultValue={customer?.billingContactName ?? ''}
          describedBy={fields.billingContactName ? 'customer-contact-error' : undefined}
          isInvalid={fields.billingContactName !== undefined}
        />
        <FieldError id="customer-contact-error" message={fields.billingContactName} />

        <TextField
          id="customer-phone"
          name="billingPhone"
          label="Phone"
          // Stored as typed: the punctuation is what the owner reads back over the phone, and the
          // tel: links strip it at the point of use.
          hint="Type it however you say it — the punctuation is kept and the tap-to-call link strips it."
          type="tel"
          inputMode="tel"
          maxLength={40}
          defaultValue={customer?.billingPhone ?? ''}
          describedBy={fields.billingPhone ? 'customer-phone-error' : undefined}
          isInvalid={fields.billingPhone !== undefined}
        />
        <FieldError id="customer-phone-error" message={fields.billingPhone} />

        <TextField
          id="customer-email"
          name="billingEmail"
          label="Billing email"
          hint="Where invoices go. Required if invoices are emailed — an emailed invoice with no address is an invoice that looks sent and was not."
          type="email"
          inputMode="email"
          maxLength={254}
          defaultValue={customer?.billingEmail ?? ''}
          describedBy={fields.billingEmail ? 'customer-email-error' : undefined}
          isInvalid={fields.billingEmail !== undefined}
        />
        <FieldError id="customer-email-error" message={fields.billingEmail} />
      </fieldset>

      {/*
        THE BILLING ADDRESS IS SEPARATE FROM EVERY PROPERTY ADDRESS, and every part of it is optional
        because most residential customers are billed at the property we service — the column is
        nullable for exactly that reason. Nothing here nags about it or marks the record incomplete.
      */}
      <fieldset className="space-y-4 rounded-md border border-hairline px-4 py-4">
        <legend className="px-1 font-display text-sm font-bold text-ink">Billing address</legend>
        <p className="text-sm text-ink-muted">
          Only if it differs from the service address. Leave it blank for a homeowner billed at the
          property we mow.
        </p>

        <TextField
          id="customer-billing-line1"
          name="billingAddressLine1"
          label="Street address"
          maxLength={200}
          defaultValue={customer?.billingAddressLine1 ?? ''}
          describedBy={fields.billingAddressLine1 ? 'customer-billing-line1-error' : undefined}
          isInvalid={fields.billingAddressLine1 !== undefined}
        />
        <FieldError id="customer-billing-line1-error" message={fields.billingAddressLine1} />

        <TextField
          id="customer-billing-line2"
          name="billingAddressLine2"
          label="Suite, unit, PO box"
          maxLength={200}
          defaultValue={customer?.billingAddressLine2 ?? ''}
          describedBy={fields.billingAddressLine2 ? 'customer-billing-line2-error' : undefined}
          isInvalid={fields.billingAddressLine2 !== undefined}
        />
        <FieldError id="customer-billing-line2-error" message={fields.billingAddressLine2} />

        <TextField
          id="customer-billing-city"
          name="billingCity"
          label="City"
          maxLength={120}
          defaultValue={customer?.billingCity ?? ''}
          describedBy={fields.billingCity ? 'customer-billing-city-error' : undefined}
          isInvalid={fields.billingCity !== undefined}
        />
        <FieldError id="customer-billing-city-error" message={fields.billingCity} />

        <TextField
          id="customer-billing-state"
          name="billingState"
          label="State"
          // Two letters rather than a 50-member picker: territories and DC are real billing
          // addresses, and a closed list would reject a legitimate one with no way forward.
          hint="Two-letter code — IN, OH, MI."
          maxLength={2}
          autoCapitalize="characters"
          defaultValue={customer?.billingState ?? ''}
          describedBy={fields.billingState ? 'customer-billing-state-error' : undefined}
          isInvalid={fields.billingState !== undefined}
        />
        <FieldError id="customer-billing-state-error" message={fields.billingState} />

        <TextField
          id="customer-billing-zip"
          name="billingPostalCode"
          label="ZIP code"
          hint="Five digits, or ZIP+4."
          inputMode="numeric"
          maxLength={10}
          defaultValue={customer?.billingPostalCode ?? ''}
          describedBy={fields.billingPostalCode ? 'customer-billing-zip-error' : undefined}
          isInvalid={fields.billingPostalCode !== undefined}
        />
        <FieldError id="customer-billing-zip-error" message={fields.billingPostalCode} />
      </fieldset>

      {/*
        HOW AND WHEN THEY PAY. TERMS AND A DELIVERY METHOD ARE NOT AMOUNTS — there is no money field
        anywhere on this form, and `customers` carries no money column at all. If one ever lands it
        gets a `*Micros` name and goes through src/lib/money.ts (ADR-0005).
      */}
      <fieldset className="space-y-4 rounded-md border border-hairline px-4 py-4">
        <legend className="px-1 font-display text-sm font-bold text-ink">How they pay</legend>

        <SelectField
          id="customer-terms"
          name="terms"
          label="Payment terms"
          hint="When the invoice is due. Government and larger commercial accounts are usually the slowest."
          defaultValue={customer?.terms ?? 'due_on_receipt'}
          isInvalid={fields.terms !== undefined}
          describedBy={fields.terms ? 'customer-terms-error' : undefined}
        >
          {PAYMENT_TERMS.map((candidate) => (
            <option key={candidate} value={candidate}>
              {PAYMENT_TERMS_LABEL[candidate]}
            </option>
          ))}
        </SelectField>
        <FieldError id="customer-terms-error" message={fields.terms} />

        {/*
          THE FIRST OPTION ON A CREATE IS "FOLLOW THE CONTACT DETAILS", NOT "EMAILED", and that is the
          fix for a real contradiction in the column definitions rather than a UI preference.

          `invoice_delivery_method` defaults to `'email'` in the schema while
          `customers_email_delivery_requires_email` forbids exactly that with a null billing email —
          verified against the live database, where `insert into customers (name) values (...)` fails
          the constraint. So a picker that preselected "Emailed" would make the name-only create this
          whole form is designed around IMPOSSIBLE: the operator types a name, presses save, and is
          told to add an email address they were never asked for.

          An empty value means "decide from what I gave you": email when there is an address, post when
          there is not. Choosing "Emailed" explicitly and leaving the address blank is still refused,
          because that one IS a mistake — an invoice that looks sent and was not.

          On EDIT there is no such option: the row already has a real value, and offering "decide for
          me" against a saved account would invite silently changing how a customer is billed.
        */}
        <SelectField
          id="customer-delivery"
          name="invoiceDeliveryMethod"
          label="How invoices reach them"
          hint="“Emailed” needs a billing email above — the database refuses that combination, because an invoice that looks sent and was not is the worst failure this record has."
          defaultValue={customer?.invoiceDeliveryMethod ?? ''}
          isInvalid={fields.invoiceDeliveryMethod !== undefined}
          describedBy={fields.invoiceDeliveryMethod ? 'customer-delivery-error' : undefined}
        >
          {!isEdit ? (
            <option value="">Follow the contact details — emailed if there’s an address</option>
          ) : null}
          {INVOICE_DELIVERY_METHODS.map((candidate) => (
            <option key={candidate} value={candidate}>
              {INVOICE_DELIVERY_LABEL[candidate]}
            </option>
          ))}
        </SelectField>
        <FieldError id="customer-delivery-error" message={fields.invoiceDeliveryMethod} />

        <TextField
          id="customer-since"
          name="customerSince"
          label="Customer since"
          // A calendar date, not an instant: nobody records the hour they won an account, and a plain
          // date avoids the "signed on the 1st in UTC, the 31st locally" tenure bug.
          hint="Roughly when the account was won. A date, not a time — it is only ever read as a month and year."
          type="date"
          defaultValue={customer?.customerSince ?? ''}
          describedBy={fields.customerSince ? 'customer-since-error' : undefined}
          isInvalid={fields.customerSince !== undefined}
        />
        <FieldError id="customer-since-error" message={fields.customerSince} />

        {/*
          THE CERTIFICATE, SHOWN ONLY FOR AN ORG ACCOUNT — mirroring
          `customers_tax_exempt_requires_org_type`. Without JS the field is always rendered (see the
          boundary note at the top) and the server rejects a certificate on a residential account
          either way, so hiding it is a convenience rather than the enforcement.

          A certificate on a residential account would wrongly ZERO THE TAX on their invoices, which
          is a real billing error rather than a tidiness rule — which is why it is refused rather than
          ignored.
        */}
        {canBeTaxExempt(type) ? (
          <>
            <TextField
              id="customer-tax-exempt"
              name="taxExemptCertificate"
              label="Tax exemption certificate"
              hint="The number that has to appear on their invoices years from now. Blank if they are not exempt."
              maxLength={120}
              defaultValue={customer?.taxExemptCertificate ?? ''}
              describedBy={fields.taxExemptCertificate ? 'customer-tax-exempt-error' : undefined}
              isInvalid={fields.taxExemptCertificate !== undefined}
            />
            <FieldError id="customer-tax-exempt-error" message={fields.taxExemptCertificate} />
          </>
        ) : (
          // The value still has to reach the server on a type change, or switching a commercial
          // account to residential would leave the old certificate in the row and trip the check
          // constraint.
          <input type="hidden" name="taxExemptCertificate" value="" />
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        {/* A real <button type="submit"> inside a <form>, so Enter submits from any field with no
            keydown handler. That is the browser's behaviour and it is worth not breaking. */}
        <SubmitButton isEdit={isEdit} />
        <LinkButton
          href={isEdit ? `/customers/${customer.id}` : '/customers'}
          variant="outline"
          size="lg"
        >
          Cancel
        </LinkButton>
      </div>
    </form>
  )
}
