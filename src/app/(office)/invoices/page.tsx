import type { Metadata } from 'next'
import Link from 'next/link'

import { getConnection } from '@/accounting/quickbooks'
import { requirePermission } from '@/auth/guard'
import { InvoiceRowActions } from '@/components/office/invoice-forms'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { db } from '@/db/client'
import { getInvoiceList, type InvoiceLine } from '@/db/queries/invoices'
import { connectionSummary } from '@/accounting/connection-summary'
import { businessLocalDate } from '@/lib/datetime'
import { getSettings, senderFor } from '@/messaging/outbox'

import { LeadsDenied, PAGE_TITLE } from '../leads/lead-page-shell'

export const metadata: Metadata = { title: `Invoices — ${brand.name}` }

export default async function InvoicesPage() {
  const auth = await requirePermission('invoice:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  const list = await getInvoiceList({ role: auth.data.role }, businessLocalDate())
  if (list === null) return null
  const settings = await getSettings(db)
  const quickbooks = connectionSummary(await getConnection(db))
  const { messagesOn } = settings
  const canSend = senderFor(settings) !== null
  const isEmpty = list.late.length + list.waiting.length + list.paid.length === 0

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className={PAGE_TITLE}>Invoices</h1>
          {isEmpty ? null : (
            <p className="mt-2 text-lg text-ink">
              <strong className="font-semibold">{list.owedLabel}</strong> owed to you
              {list.late.length > 0 ? (
                <>
                  , <strong className="font-semibold text-danger-ink">{list.lateLabel}</strong> of it late
                </>
              ) : null}
            </p>
          )}
        </div>
        <LinkButton href="/invoices/new" variant="accent" size="lg">
          Add invoice
        </LinkButton>
      </div>
      <p className="mt-3 max-w-prose text-base text-ink-muted">
        {messagesOn && !canSend
          ? 'Reminders are written but not emailed, because your business email isn’t connected.'
          : messagesOn
          ? 'We email people before an invoice is due and again if it’s late. The reminders stop once it’s paid.'
          : 'Reminders are switched off, so nobody is being emailed.'}{' '}
        <Link href="/settings" className="underline underline-offset-4 hover:text-ink">
          {!messagesOn ? 'Turn them on' : canSend ? 'Change what they say' : 'Open settings'}
        </Link>
      </p>
      <p className="mt-1 max-w-prose text-base text-ink-muted">
        {quickbooks.isConnected ? (
          <>
            <span className={quickbooks.isTrouble ? 'font-medium text-danger-ink' : undefined}>{quickbooks.label}</span>{' '}
            {quickbooks.isTrouble ? null : 'Payments you record there show up here by themselves. '}
          </>
        ) : (
          'Use QuickBooks Desktop? Your unpaid invoices can come in by themselves. '
        )}
        <Link href="/settings/quickbooks" className="underline underline-offset-4 hover:text-ink">
          {quickbooks.isConnected ? 'QuickBooks settings' : 'Connect QuickBooks'}
        </Link>
      </p>
      {isEmpty ? (
        <p className="mt-8 max-w-prose text-lg text-ink">
          {quickbooks.isConnected
            ? 'No unpaid invoices. New ones come in from QuickBooks by themselves.'
            : 'No invoices yet. Add one you’ve sent, and we’ll do the reminding until it’s paid.'}
        </p>
      ) : null}
      <InvoiceGroup id="late" title="Late" lines={list.late} />
      <InvoiceGroup id="waiting" title="Not due yet" lines={list.waiting} />
      <InvoiceGroup id="paid" title="Recently paid" lines={list.paid} />
    </>
  )
}

function InvoiceGroup({ id, title, lines }: { id: string; title: string; lines: readonly InvoiceLine[] }) {
  if (lines.length === 0) return null
  return (
    <section aria-labelledby={id} className="mt-6">
      <h2 id={id} className="lettering text-2xl leading-tight font-bold text-ink">
        {title} <span className="ml-1 font-normal text-ink-muted">{lines.length}</span>
      </h2>
      <ul className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
        {lines.map((line) => (
          <li key={line.id} className="grid items-center gap-x-6 gap-y-3 px-4 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_auto]">
            <div>
              <Link href={`/customers/${line.customer.id}`} className="lettering text-xl font-bold text-ink hover:underline">
                {line.customer.name}
              </Link>
              <p className="flex flex-wrap gap-x-4 text-base text-ink">
                <span className="tabular font-semibold">{line.amountLabel}</span>
                <span className="text-ink-muted">Invoice {line.number}</span>
              </p>
            </div>
            <div className="text-base">
              <p className={line.isLate ? 'font-semibold text-danger-ink' : 'text-ink'}>{line.dueLabel}</p>
              {line.isPaid ? null : <p className="text-sm text-ink-muted">{reminderText(line)}</p>}
              {line.isLate && line.customer.phone ? (
                <a href={`tel:${line.customer.phone.replace(/[^\d+]/g, '')}`} className="tabular text-ink underline underline-offset-4">
                  {line.customer.phone}
                </a>
              ) : null}
            </div>
            <InvoiceRowActions
              id={line.id}
              label={`invoice ${line.number}, ${line.customer.name}`}
              isPaid={line.isPaid}
              isPaused={line.remindersPaused}
              isFromQuickbooks={line.isFromQuickbooks}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

function reminderText(line: InvoiceLine): string {
  if (!line.customer.hasEmail) return 'No email on file, so we can’t remind them'
  if (line.remindersPaused) return 'Reminders stopped'
  return line.reminderLabel ?? 'No reminder yet'
}
