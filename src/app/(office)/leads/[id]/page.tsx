import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { requirePermission } from '@/auth/guard'
import { LogLeadForm, LoseLeadForm, ReopenLeadForm } from '@/components/office/lead-forms'
import { QuotePanel } from '@/components/office/quote-panel'
import { LeadContact, LeadStageMark, leadSourceText } from '@/components/office/lead-parts'
import type { LeadRecord } from '@/components/office/lead-view-model'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getLead } from '@/db/queries/leads'
import { getRecentDeliveries } from '@/db/queries/messages'
import { getQuote } from '@/db/queries/quotes'
import { businessLocalDate } from '@/lib/datetime'
import { isOpenStage, LEAD_LOST_REASON_LABEL, LEAD_STAGE_LABEL } from '@/lib/leads'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../lead-page-shell'

// Static: a title is not access-controlled by the page body, so it must not name the person.
export const metadata: Metadata = { title: `Lead — ${brand.name}` }

const H2 = 'lettering text-2xl leading-tight font-bold text-ink'
const PANEL = 'rounded-md border border-hairline-strong bg-surface p-4'

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />

  const lead = await getLead((await params).id, { role: auth.data.role }, businessLocalDate())
  if (lead === null) notFound()
  const emails = await getRecentDeliveries({ role: auth.data.role }, { leadId: lead.id })
  const quote = await getQuote(lead.id, { role: auth.data.role }, businessLocalDate())
  const isOpen = isOpenStage(lead.stage)
  const cityLine = [lead.city, [lead.state, lead.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')

  return (
    <>
      <BackLink href="/leads">All leads</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className={PAGE_TITLE}>{lead.name}</h1>
          <div className="mt-2">
            <LeadContact lead={lead} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/leads/${lead.id}/edit`} variant="outline" size="lg">
            Edit lead
          </LinkButton>
          {isOpen ? (
            <LinkButton href={`/leads/${lead.id}/win`} variant="accent" size="lg">
              They said yes
            </LinkButton>
          ) : null}
        </div>
      </div>

      <div className="mt-6 grid items-start gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <QuotePanel lead={lead} quote={quote} isOpen={isOpen} />
          {isOpen ? (
            <section aria-labelledby="lead-log" className={PANEL}>
              <h2 id="lead-log" className={`${H2} mb-3`}>
                After you talk to them
              </h2>
              <LogLeadForm lead={lead} />
            </section>
          ) : (
            <ClosedPanel lead={lead} />
          )}

          <section aria-labelledby="lead-history">
            <h2 id="lead-history" className={H2}>
              History
            </h2>
            {/* A lead always has at least the event that created it. */}
            <ol className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
              {lead.history.map((entry) => (
                <li key={entry.id} className="px-4 py-3">
                  {entry.note ? <p className="max-w-prose text-base whitespace-pre-line text-ink">{entry.note}</p> : null}
                  <p className="flex flex-wrap gap-x-4 text-sm text-ink-muted">
                    {entry.toStage ? (
                      <span className="font-medium text-ink">
                        {entry.toStage === 'new' ? 'Lead added' : `Moved to ${LEAD_STAGE_LABEL[entry.toStage].toLowerCase()}`}
                      </span>
                    ) : null}
                    <span className="tabular">{entry.whenLabel}</span>
                    {entry.who ? <span>{entry.who}</span> : null}
                  </p>
                </li>
              ))}
            </ol>
          </section>

          {emails.length > 0 ? (
            <section aria-labelledby="lead-emails">
              <h2 id="lead-emails" className={H2}>
                Automatic emails
              </h2>
              <ul className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
                {emails.map((email) => (
                  <li key={email.id} className="flex flex-wrap gap-x-4 px-4 py-3 text-base text-ink">
                    <span className="font-medium">{email.title}</span>
                    <span className="text-ink-muted">
                      {email.statusLabel} {email.whenLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <div className="space-y-6">
          <section aria-labelledby="lead-about">
            <h2 id="lead-about" className={H2}>
              About them
            </h2>
            <dl className="mt-2 space-y-3 text-base text-ink">
              <Fact label="Where it stands">
                <LeadStageMark stage={lead.stage} />
              </Fact>
              {isOpen ? (
                <Fact label="Follow up">
                  <span className={lead.isDue ? 'font-semibold text-danger-ink' : undefined}>
                    {lead.followUpLabel ?? 'No date set'}
                  </span>
                </Fact>
              ) : null}
              <Fact label="What they asked for">{lead.request ?? 'Not written down'}</Fact>
              <Fact label="How they heard about you">{leadSourceText(lead)}</Fact>
              <Fact label="Where the work is">
                {lead.addressLine1 ?? (cityLine === '' ? 'No address yet' : null)}
                {cityLine === '' ? null : <span className="block">{cityLine}</span>}
              </Fact>
              <Fact label="Got in touch">{lead.receivedLabel}</Fact>
            </dl>
          </section>

          {isOpen ? (
            // Collapsed: closing a lead should not sit one click from saving a call.
            <details className={PANEL}>
              <summary className="cursor-pointer text-base font-medium text-ink">It didn’t work out</summary>
              <div className="mt-4">
                <LoseLeadForm leadId={lead.id} />
              </div>
            </details>
          ) : null}
        </div>
      </div>
    </>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="whitespace-pre-line">{children}</dd>
    </div>
  )
}

function ClosedPanel({ lead }: { lead: LeadRecord }) {
  return (
    <section aria-label="Outcome" className={PANEL}>
      {lead.stage === 'won' ? (
        <p className="text-lg text-ink">
          <strong className="font-semibold">You won this one.</strong>{' '}
          {lead.customer ? (
            <>
              They are now a customer:{' '}
              <Link href={`/customers/${lead.customer.id}`} className="font-medium underline underline-offset-4">
                {lead.customer.name}
              </Link>
            </>
          ) : (
            'The customer record has since been removed.'
          )}
        </p>
      ) : (
        <>
          <p className="mb-3 text-lg text-ink">
            <strong className="font-semibold">This one didn’t work out.</strong>{' '}
            {lead.lostReason ? `${LEAD_LOST_REASON_LABEL[lead.lostReason]}.` : null}
          </p>
          <ReopenLeadForm leadId={lead.id} />
        </>
      )}
    </section>
  )
}
