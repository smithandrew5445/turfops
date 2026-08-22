import { Panel, PanelBody, PanelFooter, PanelHeader } from '@/components/ui/panel'
import {
  CUSTOMER_STATUS_MEANING,
  INVOICE_DELIVERY_LABEL,
  PAYMENT_TERMS_LABEL,
  type CustomerRecord,
} from './customer-list-view-model'

// THE BILLING PANEL — the facts that decide how an invoice reaches this account and when it is due.
//
// This is the panel that justifies the customer having its own screen at all. Terms, delivery method
// and the tax-exemption certificate are attributes of the BILLING ENTITY, not of any address
// (docs/domain-rules.md §5) — an HOA with three properties has one set of terms, and putting them on
// a property record would mean three copies to keep in agreement.
//
// OFFICE ONLY. `terms`, `invoice_delivery_method` and `tax_exempt_certificate` are all on the
// redaction list in src/lib/auth/roles.ts, and this component is only ever rendered behind
// `customer:read:list` — a permission crew cannot hold, enforced by a module-load invariant. There
// is no crew-reachable surface in this feature.
//
// NO AMOUNTS. Terms are not money; there is no balance, no lifetime value, and no revenue figure
// here. See the note in customer-list-view-model.ts — ADR-0014, and no verified period aggregate
// exists to compute one from.

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <dt className="text-xs font-medium tracking-wide text-ink-subtle uppercase">{label}</dt>
      <dd className="text-sm text-ink">{children}</dd>
    </div>
  )
}

export function CustomerBillingPanel({ customer }: { customer: CustomerRecord }) {
  const headingId = 'billing-heading'

  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader title="Billing" titleId={headingId} />
      <PanelBody>
        <dl className="space-y-2">
          <Row label="Terms">{PAYMENT_TERMS_LABEL[customer.terms]}</Row>
          <Row label="Invoices">{INVOICE_DELIVERY_LABEL[customer.invoiceDeliveryMethod]}</Row>
          {/*
            THE CERTIFICATE NUMBER IS SHOWN, not merely stored, and that is the whole reason it is a
            column: it has to be reproducible on an invoice years later (the schema says so). Only a
            commercial or government account can carry one — `customers_tax_exempt_requires_org_type`
            — so its presence is itself the answer to "is this account tax exempt".
          */}
          {customer.taxExemptCertificate !== null ? (
            <Row label="Tax exempt">
              <span className="tabular">{customer.taxExemptCertificate}</span>
            </Row>
          ) : null}
        </dl>

        {/*
          THE BILLING ADDRESS, and its absence is a real answer rather than missing data. Most
          residential customers are billed at the property we service (the column comment says so), so
          an empty block says that instead of showing five blanks — an unexplained gap reads as
          missing DATA, a stated one reads as the ordinary case.
        */}
        <div className="mt-3 border-t border-hairline pt-3">
          <p className="text-xs font-medium tracking-wide text-ink-subtle uppercase">
            Billing address
          </p>
          {customer.billingAddressLines.length > 0 ? (
            <address className="mt-1 text-sm not-italic text-ink">
              {customer.billingAddressLines.map((line) => (
                // Stable key: the composed line text. These lines are derived from five columns and
                // have no ids, and an index key would be wrong the moment a line is added above.
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </address>
          ) : (
            <p className="mt-1 text-sm text-ink-muted">
              None on file — billed at the service address.
            </p>
          )}
        </div>
      </PanelBody>

      {/* The status sentence lives in the footer rather than beside the badge in the header, because
          it is an explanation and not a label. The badge carries the fact; this carries the
          consequence. */}
      <PanelFooter>{CUSTOMER_STATUS_MEANING[customer.status]}</PanelFooter>
    </Panel>
  )
}
