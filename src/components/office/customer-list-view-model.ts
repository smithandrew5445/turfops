// THE PROP SHAPE THE CUSTOMER SCREENS NEED (TURF-009).
//
// Declared component-side and imported BY the query, for the same reason
// `property-list-view-model.tsx` is: components may not import from `@/db/*`
// (eslint.config.mjs, ADR-0001), so the shared contract has to live on this side of that line.
// The query satisfies it; the table and the panels render it; neither owns it alone.
//
// A CUSTOMER IS THE BILLING ENTITY, NEVER THE SERVICE LOCATION (docs/domain-rules.md §5). One HOA
// is one customer with many properties, one invoice, one contact. Every type in this file is
// shaped by that: the customer carries contact and billing facts, and the ADDRESSES hang off it as
// a list of properties that each link to their own record.

// ---------------------------------------------------------------------------
// Status — three members, not the two the ticket names
// ---------------------------------------------------------------------------

// Mirrors the `customer_status` pgEnum in src/db/schema/customers.ts. Restated rather than imported
// because `@/db/*` is off-limits from a component (ADR-0001) and a Zod enum needs a runtime array.
// The duplication is checked, not trusted: customers.test.ts asserts this array against
// `customerStatus.enumValues`, in order.
//
// THE TICKET SAYS TWO STATUSES AND THE DATA HAS THREE. TURF-009's criteria name "active (green),
// suspended (red)" and were written before `inactive` existed in the schema and the seed (Nordgren
// Family Trust is inactive today). Rendering an unstyled badge for the third would be the worst of
// the three options, so all three are styled and labelled — see CUSTOMER_STATUS_MEANING for why
// the two non-active ones must not look alike.
export const CUSTOMER_STATUSES = ['active', 'suspended', 'inactive'] as const

export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number]

export const CUSTOMER_STATUS_LABEL: Readonly<Record<CustomerStatus, string>> = {
  active: 'Active',
  suspended: 'Suspended',
  inactive: 'Closed',
}

/**
 * Status colour as a TOKEN LOOKUP, never a per-screen decision (see src/components/ui/badge.tsx).
 *
 * JUDGEMENT CALL 3 — `inactive` IS NOT A PALER `suspended`. They are different business facts with
 * opposite operational consequences, and one shared "not active" grey would collapse them:
 *
 *   `suspended` is NON-PAYMENT and it is OPERATIONAL. The crew must not work this account, and the
 *              consequence of missing it is a crew doing unpaid work. It gets `danger` — the same
 *              red the property record and the field screen already use for it, so the fact wears
 *              one colour everywhere in the app.
 *
 *   `inactive` is a CLOSED ACCOUNT and it is HISTORICAL. Nobody is doing anything wrong; we simply
 *              no longer serve them, and the row exists because it anchors invoices and completed
 *              visits that are financial and legal records. It gets `idle` — the neutral tone,
 *              because a closed account is not an alarm and colouring it red would train the
 *              operator to ignore red.
 *
 * The distinction is deliberately carried by the LABEL and the sentence too, not by colour alone
 * (docs/standards.md § Accessibility). "Closed" rather than "Inactive" as the visible label,
 * because "inactive" and "suspended" are near-synonyms in English and are not near-synonyms here.
 */
export const CUSTOMER_STATUS_TONE: Readonly<Record<CustomerStatus, 'complete' | 'danger' | 'idle'>> =
  {
    active: 'complete',
    suspended: 'danger',
    inactive: 'idle',
  }

/**
 * One sentence per status, stating the operational consequence.
 *
 * DELIBERATELY DOES NOT INVENT A RULE THE SCHEMA DOES NOT ENFORCE. Nothing in the database stops a
 * visit being scheduled against a suspended or closed account, and nothing here claims otherwise —
 * the suspended sentence says the crew screen blocks the work (which it does, docs/domain-rules.md
 * §5) and the closed sentence says only that we keep the history. Neither promises a constraint.
 */
export const CUSTOMER_STATUS_MEANING: Readonly<Record<CustomerStatus, string>> = {
  active: 'Working account. Visits schedule and bill as normal.',
  suspended:
    'On hold for non-payment. The field screen blocks work at this account’s properties — a crew must not work it until the hold is lifted.',
  inactive:
    'Closed account. We no longer service it; the record and its invoice history are kept deliberately.',
}

// ---------------------------------------------------------------------------
// Type — three members, and `government` is not decoration
// ---------------------------------------------------------------------------

// Mirrors the `customer_type` pgEnum. `government` is separate from `commercial` because it drives
// sales-tax exemption and slower payment terms (the schema says so at the column), not because the
// UI wanted a third label — Larkhaven Township — Public Works is net_60 with a tax-exemption
// certificate on file. Asserted against the pgEnum in customers.test.ts.
export const CUSTOMER_TYPES = ['residential', 'commercial', 'government'] as const

export type CustomerType = (typeof CUSTOMER_TYPES)[number]

export const CUSTOMER_TYPE_LABEL: Readonly<Record<CustomerType, string>> = {
  residential: 'Residential',
  commercial: 'Commercial',
  government: 'Government',
}

// ---------------------------------------------------------------------------
// Billing preferences
// ---------------------------------------------------------------------------

// Mirrors the `payment_terms` pgEnum. NOT money: these are the terms, not an amount, so nothing
// here goes through src/lib/money.ts and there is no `formatMicros` call anywhere in this feature.
export const PAYMENT_TERMS = [
  'due_on_receipt',
  'net_15',
  'net_30',
  'net_60',
  'card_on_file',
] as const

export type PaymentTerms = (typeof PAYMENT_TERMS)[number]

export const PAYMENT_TERMS_LABEL: Readonly<Record<PaymentTerms, string>> = {
  due_on_receipt: 'Due on receipt',
  net_15: 'Net 15',
  net_30: 'Net 30',
  net_60: 'Net 60',
  card_on_file: 'Card on file',
}

// Mirrors the `invoice_delivery` pgEnum. `customers_email_delivery_requires_email` makes `email`
// delivery illegal without a billing email — mirrored in the Zod schema so the operator gets an
// inline sentence rather than a constraint violation (ADR-0003).
export const INVOICE_DELIVERY_METHODS = ['email', 'mail', 'quickbooks'] as const

export type InvoiceDeliveryMethod = (typeof INVOICE_DELIVERY_METHODS)[number]

export const INVOICE_DELIVERY_LABEL: Readonly<Record<InvoiceDeliveryMethod, string>> = {
  email: 'Emailed',
  mail: 'Posted',
  quickbooks: 'QuickBooks',
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export type CustomerListRow = {
  id: string
  name: string
  type: CustomerType
  status: CustomerStatus
  /** The person we actually call. Null is ordinary on a residential account billed to itself. */
  billingContactName: string | null
  billingPhone: string | null
  billingEmail: string | null
  /**
   * Live properties on the account — the figure that makes §5 visible. One HOA showing "3
   * properties" is the whole point of the customer being a separate record from the address.
   *
   * Counts only `deleted_at is null` properties, including archived (`is_active = false`) ones:
   * the office question this answers is "how big is this account", and an archived address is
   * still on the books. The detail screen distinguishes them; a single number on a list row
   * cannot.
   */
  propertyCount: number
}

// There is deliberately NO money field on a list row, and no lifetime-value or revenue column
// anywhere in this feature. `customers` carries terms and a delivery method, not amounts, and a
// revenue-per-account figure is meaningless without a period ("this season" / "trailing 12
// months"). Choosing one silently here would put a number on screen nobody can reconcile against
// the Slice 6 account roll-up — ADR-0014, and no verified period aggregate exists yet. Whoever
// adds it: `formatMicros` renders exactly two decimals, which is right for an AMOUNT and wrong for
// a per-unit rate (that one is `formatRate`).

/**
 * The list's controls. Two axes and they are two questions, not one.
 *
 * `status` — the account's standing. Defaults to `all`, deliberately: the whole reason the filter
 *            exists is that a suspended account must be FINDABLE, and hiding it by default would
 *            defeat that. Same default and same reasoning as the property list's `account` axis.
 * `q`      — a case-insensitive name search. The first search box in the app; see the query
 *            module for why it is a plain form GET.
 */
export type CustomerListFilters = {
  status: 'all' | CustomerStatus
  /** Trimmed search text, or null when not searching. Round-trips into the input's value. */
  q: string | null
  sort: 'name' | 'properties'
  dir: 'asc' | 'desc'
}

export type CustomerListCounts = {
  /** Rows matching the current SEARCH, before the status filter — the chips' denominator. */
  total: number
  active: number
  suspended: number
  inactive: number
  /**
   * Every customer on the books, ignoring the status filter AND the search.
   *
   * Its one job is to let the screen tell "no customers yet" (which wants the action that fills
   * the list) apart from "nothing matched" (which wants a way back out). A count of the filtered
   * set is 0 for both, and one message would be wrong for one of them.
   */
  bookTotal: number
}

export type CustomerList = {
  rows: readonly CustomerListRow[]
  counts: CustomerListCounts
  /** The filters actually applied, so the controls cannot disagree with the rows. */
  filters: CustomerListFilters
}

// ---------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------

/**
 * One service location on the account, as the customer record lists it.
 *
 * DELIBERATELY THIN. This is a navigation row, not a property record: it carries what identifies
 * an address and links to `/properties/[id]`, which already holds the full activity thread, the
 * standing notes, and the service-time figures. Restating any of that here would be a second copy
 * to keep in agreement with the first.
 */
export type CustomerPropertyRow = {
  id: string
  /** Operator shorthand — "Main St entrance". An HOA can have six properties on one street. */
  label: string | null
  addressLine1: string
  addressLine2: string | null
  city: string
  state: string
  postalCode: string
  propertyType: 'residential' | 'commercial' | 'industrial' | 'municipal'
  /** Rendered as an "Archived" marker, never by hiding the row — the address is still on the books. */
  isActive: boolean
  /**
   * Pre-formatted date of the most recent non-canceled visit, or null when there is none.
   *
   * THIS IS WHAT STANDS IN FOR THE TICKET'S "active agreement badges". There is no `agreements`
   * table in the database yet (\dt confirms it: 15 tables, none of them agreements), so an
   * agreement badge cannot be rendered from data — `getPropertyRecord` returns a hardcoded empty
   * agreement list for the same reason. "Last worked" is a fact the `visits` table actually holds,
   * it answers the question an agreement badge was standing in for ("is this address live?"), and
   * it does not invent a cadence nobody recorded.
   */
  lastVisitLabel: string | null
}

/** Contact and billing facts, formatted for the record's panels. */
export type CustomerRecord = {
  id: string
  name: string
  status: CustomerStatus
  type: CustomerType
  billingContactName: string | null
  billingEmail: string | null
  billingPhone: string | null
  /** Assembled from the five billing address columns, or null when none is recorded. */
  billingAddressLines: readonly string[]
  terms: PaymentTerms
  invoiceDeliveryMethod: InvoiceDeliveryMethod
  /** "Customer since April 2021", or null. */
  customerSinceLabel: string | null
  /**
   * A tax-exemption certificate number, present only on a commercial or government account
   * (`customers_tax_exempt_requires_org_type`). It has to be reproducible on an invoice years
   * later, which is why it is shown rather than merely stored.
   */
  taxExemptCertificate: string | null
  properties: readonly CustomerPropertyRow[]
}

/**
 * THE CUSTOMER, SHAPED FOR THE FORM — every value a string.
 *
 * Deliberately NOT `CustomerRecord`. That type is what the record RENDERS: it carries pre-formatted
 * labels and an assembled address block. A form must round-trip its own values unchanged, so it
 * needs the raw columns as text — an editor opened on `billingAddressLines` would present five
 * columns fused into one field and save the result back into one of them, destroying the other
 * four. Same split, and the same reason, as `PropertyDetails` versus `PropertyFormValues`.
 */
export type CustomerFormValues = {
  id: string
  name: string
  status: CustomerStatus
  type: CustomerType
  billingContactName: string
  billingEmail: string
  billingPhone: string
  billingAddressLine1: string
  billingAddressLine2: string
  billingCity: string
  billingState: string
  billingPostalCode: string
  terms: PaymentTerms
  invoiceDeliveryMethod: InvoiceDeliveryMethod
  /** 'YYYY-MM-DD' or ''. A calendar date — nobody records the hour they won an account. */
  customerSince: string
  taxExemptCertificate: string
}
