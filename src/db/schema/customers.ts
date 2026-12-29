import { sql } from 'drizzle-orm'
import { check, date, index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// `suspended` exists because non-payment must be able to block work in the field without
// deleting the customer or their history (docs/domain-rules.md §5). Slice 2 renders the
// hard visual block; the schema support ships here so no migration is needed for it.
export const customerStatus = pgEnum('customer_status', ['active', 'suspended', 'inactive'])

// `government` is separate from `commercial` because it drives sales-tax exemption and
// different payment terms, not because the UI wants a third label.
export const customerType = pgEnum('customer_type', ['residential', 'commercial', 'government'])

export const paymentTerms = pgEnum('payment_terms', [
  'due_on_receipt',
  'net_15',
  'net_30',
  'net_60',
  'card_on_file',
])

export const invoiceDelivery = pgEnum('invoice_delivery', ['email', 'mail', 'quickbooks'])

// A customer is the BILLING entity, never the service location. One HOA or property
// manager is one customer with many properties, one invoice, one contact.
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),

    billingContactName: text('billing_contact_name'),
    billingEmail: text('billing_email'),
    billingPhone: text('billing_phone'),

    // Billing address is separate from every property address and is nullable: most
    // residential customers are billed at the property we service.
    billingAddressLine1: text('billing_address_line1'),
    billingAddressLine2: text('billing_address_line2'),
    billingCity: text('billing_city'),
    billingState: text('billing_state'),
    billingPostalCode: text('billing_postal_code'),

    status: customerStatus('status').notNull().default('active'),
    type: customerType('type').notNull().default('residential'),
    terms: paymentTerms('terms').notNull().default('due_on_receipt'),
    // Defaults to 'mail' — the only delivery method that is self-sufficient. 'email' would
    // contradict customers_email_delivery_requires_email below on any insert that omits
    // billing_email, making a name-only customer impossible to create. The column stays
    // notNull, so a nullable "undecided" state is not an option; the default therefore has
    // to be a value that is valid against every other column's default. Callers that know
    // the customer has an email address set 'email' explicitly (see the create-customer
    // action) — this default only governs writers that say nothing at all.
    invoiceDeliveryMethod: invoiceDelivery('invoice_delivery_method').notNull().default('mail'),

    // The same customer in QuickBooks (TURF-092), and the email it last gave us. Keeping the email is how
    // we tell "he changed it in QuickBooks", which wins, from "he changed it here", which must survive.
    quickbooksId: text('quickbooks_id').unique('customers_quickbooks_id_unique'),
    quickbooksEmail: text('quickbooks_email'),

    // Date, not timestamptz: nobody records the hour they won an account, and a plain date
    // avoids the "signed on the 1st in UTC, the 31st locally" tenure-reporting bug.
    customerSince: date('customer_since'),

    // Government and non-profit accounts supply a certificate number that has to be
    // reproducible on an invoice years later.
    taxExemptCertificate: text('tax_exempt_certificate'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete: a customer anchors invoices and completed-visit history, which are
    // financial and legal records. Dropping the row would strand them.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // Serves: select … from customers where deleted_at is null order by name
    // (the office customer list, TURF-009). deleted_at leads so the partial-ish filter
    // and the sort are satisfied by one index.
    index('customers_active_name_idx').on(t.deletedAt, t.name),

    // Serves: … where status = 'suspended' and deleted_at is null order by name
    // (the non-payment worklist and the status filter chips on the customer list).
    index('customers_status_idx').on(t.status, t.deletedAt, t.name),

    // Serves: … where type = $1 (commercial-only reporting and the type filter).
    index('customers_type_idx').on(t.type, t.deletedAt),

    check('customers_name_not_blank', sql`length(btrim(${t.name})) > 0`),

    // A tax-exemption certificate on a residential account is a data-entry mistake, and
    // it would wrongly zero the tax on their invoices.
    check(
      'customers_tax_exempt_requires_org_type',
      sql`${t.taxExemptCertificate} is null or ${t.type} in ('commercial', 'government')`,
    ),

    check(
      'customers_billing_email_shape',
      sql`${t.billingEmail} is null or ${t.billingEmail} like '%_@_%'`,
    ),

    // Email delivery without an email address produces the exact failure ADR-0003 names:
    // an invoice that looks sent and was not.
    check(
      'customers_email_delivery_requires_email',
      sql`${t.invoiceDeliveryMethod} <> 'email' or ${t.billingEmail} is not null`,
    ),
  ],
)
