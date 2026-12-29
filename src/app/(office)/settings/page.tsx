import type { Metadata } from 'next'
import Link from 'next/link'

import { connectionSummary } from '@/accounting/connection-summary'
import { getConnection } from '@/accounting/quickbooks'
import { emailApiKey } from '@/adapters/notifier/email-resend'
import { submitMessagesSwitch, submitMorningSwitch } from '@/actions/settings'
import { requirePermission } from '@/auth/guard'
import { requireAuthUrl } from '@/auth/config'
import { BusinessForm, DomainForm } from '@/components/office/settings-forms'
import { Button, LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { db } from '@/db/client'
import { getMessages, getRecentDeliveries, type DeliveryLine, type MessageSummary } from '@/db/queries/messages'
import { MESSAGES } from '@/lib/messages'
import { getSettings, senderFor, type Settings } from '@/messaging/outbox'

import { LeadsDenied, PAGE_TITLE } from '../leads/lead-page-shell'

export const metadata: Metadata = { title: `Settings — ${brand.name}` }

const H2 = 'lettering text-2xl leading-tight font-bold text-ink'
const PANEL = 'mt-2 rounded-md border border-hairline-strong bg-surface p-4'

export default async function SettingsPage() {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  const viewer = { role: auth.data.role }
  const [settings, messages, deliveries] = [await getSettings(db), await getMessages(viewer), await getRecentDeliveries(viewer)]
  const { name, phone, website, mailingAddress, email } = settings
  const quickbooks = connectionSummary(await getConnection(db))
  const formUrl = `${requireAuthUrl()}/quote`

  return (
    <div className="max-w-4xl space-y-8">
      <h1 className={PAGE_TITLE}>Settings</h1>

      <section aria-labelledby="business">
        <h2 id="business" className={H2}>Your business</h2>
        <div className={PANEL}>
          <BusinessForm business={{ name, phone, website, mailingAddress, email }} />
        </div>
      </section>

      <section aria-labelledby="email">
        <h2 id="email" className={H2}>Sending email as your business</h2>
        <div className={PANEL}>
          <EmailSetup settings={settings} isAvailable={emailApiKey() !== null} />
        </div>
      </section>

      <section aria-labelledby="messages">
        <h2 id="messages" className={H2}>Automatic messages</h2>
        <div className={PANEL}>
          <Switch
            isOn={settings.messagesOn}
            on={
              senderFor(settings) === null
                ? 'Messages are on, but nothing is emailed until your business email is connected.'
                : 'Messages are on. They go out by themselves.'
            }
            off="Messages are off. Nobody is being emailed."
            what="messages"
            action={submitMessagesSwitch}
          />
        </div>
        <MessageGroup title="To people asking for work" messages={messages.filter((m) => MESSAGES[m.kind].group === 'leads')} />
        <MessageGroup title="To customers about invoices" messages={messages.filter((m) => MESSAGES[m.kind].group === 'invoices')} />
      </section>

      <section aria-labelledby="quickbooks">
        <h2 id="quickbooks" className={H2}>QuickBooks</h2>
        <div className={`${PANEL} flex flex-wrap items-center justify-between gap-3`}>
          <p className={`max-w-prose text-base font-medium ${quickbooks.isTrouble ? 'text-danger-ink' : 'text-ink'}`}>
            {quickbooks.isConnected ? quickbooks.label : 'Bring in your unpaid invoices from QuickBooks Desktop, so you don’t type them twice.'}
          </p>
          <LinkButton href="/settings/quickbooks" variant="outline" size="lg">
            {quickbooks.isConnected ? 'QuickBooks settings' : 'Connect QuickBooks'}
          </LinkButton>
        </div>
      </section>

      <section aria-labelledby="morning">
        <h2 id="morning" className={H2}>Your morning email</h2>
        <div className={PANEL}>
          <p className="mb-3 max-w-prose text-base text-ink">
            One email to you each morning with who to call and which invoices are late. Nothing to do means no email.
          </p>
          <Switch
            isOn={settings.morningEmailOn}
            on={settings.messagesOn ? 'It’s on.' : 'It’s on, but it waits until automatic messages are on.'}
            off="It’s off."
            what="the morning email"
            action={submitMorningSwitch}
          />
        </div>
      </section>

      <section aria-labelledby="quote-form">
        <h2 id="quote-form" className={H2}>Your quote form</h2>
        <div className={`${PANEL} space-y-3 text-base text-ink`}>
          <p className="max-w-prose">People fill this in and they show up in Leads, ready to call.</p>
          <FormLink label="For your website and text messages" url={formUrl} />
          <FormLink label="For the button on your Facebook page" url={`${formUrl}?from=facebook`} />
        </div>
      </section>

      <section aria-labelledby="sent">
        <h2 id="sent" className={H2}>Recent messages</h2>
        {deliveries.length === 0 ? (
          <p className="mt-2 text-base text-ink-muted">Nothing yet. Every automatic message will be listed here.</p>
        ) : (
          <Deliveries lines={deliveries} />
        )}
      </section>
    </div>
  )
}

function Switch({ isOn, on, off, what, action }: {
  isOn: boolean; on: string; off: string; what: string; action: (formData: FormData) => Promise<void>
}) {
  return (
    <form action={action} className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-base font-medium text-ink">{isOn ? on : off}</p>
      <input type="hidden" name="turn" value={isOn ? 'off' : 'on'} />
      <Button type="submit" variant={isOn ? 'outline' : 'accent'} size="lg">
        Turn {isOn ? 'off' : 'on'} {what}
      </Button>
    </form>
  )
}

function EmailSetup({ settings, isAvailable }: { settings: Settings; isAvailable: boolean }) {
  if (settings.emailDomainVerified) {
    return <p className="text-base font-medium text-ink">Connected. Emails come from {settings.email}, and replies go there too.</p>
  }
  if (settings.email === null) {
    return <p className="text-base text-ink">Add your business email above and save. Then you can connect it here.</p>
  }
  if (!isAvailable) {
    return (
      <p className="max-w-prose text-base text-ink">
        This copy of the app can’t send email. Messages are written and listed below, so you can see what would have gone out.
      </p>
    )
  }
  const records = settings.emailDnsRecords
  return (
    <div className="space-y-4">
      {records === null ? (
        <p className="max-w-prose text-base text-ink">
          Connect {settings.email} so messages come from you. It takes one step from whoever set up your website.
        </p>
      ) : (
        <>
          <p className="max-w-prose text-base text-ink">
            Send this list to whoever set up your website and ask them to “add these DNS records”. When they’re done, check again.
          </p>
          {/* Text in one block, so it can be copied into an email whole. */}
          <pre tabIndex={0} aria-label="DNS records to add" className="overflow-x-auto rounded-sm bg-sunken p-3 text-sm text-ink">
            {records
              .map((r) => [`Type: ${r.type}`, `Name: ${r.name}`, `Value: ${r.value}`, r.priority === null ? '' : `Priority: ${r.priority}`, r.isFound ? 'Found' : 'Not found yet'].filter(Boolean).join('\n'))
              .join('\n\n')}
          </pre>
        </>
      )}
      <DomainForm isStarted={records !== null} />
    </div>
  )
}

function MessageGroup({ title, messages }: { title: string; messages: readonly MessageSummary[] }) {
  return (
    <>
      <h3 className="mt-4 text-base font-semibold text-ink">{title}</h3>
      <ul className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
        {messages.map((message) => {
          const { title: name, waitUnit, when } = MESSAGES[message.kind]
          return (
            <li key={message.kind}>
              <Link href={`/settings/messages/${message.kind}`} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-sunken">
                <span>
                  <span className="block text-base font-semibold text-ink underline decoration-hairline-strong underline-offset-4">{name}</span>
                  <span className="block text-sm text-ink-muted">
                    Goes out {waitUnit === null ? when : `${message.waitDays} ${message.waitDays === 1 ? waitUnit.replace('days', 'day') : waitUnit}`}
                  </span>
                </span>
                <span className={message.isOn ? 'text-base font-medium text-ink' : 'text-base text-ink-muted'}>{message.isOn ? 'On' : 'Off'}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function FormLink({ label, url }: { label: string; url: string }) {
  return (
    <p>
      <span className="block text-sm text-ink-muted">{label}</span>
      <a href={url} className="break-all font-medium underline underline-offset-4">{url}</a>
    </p>
  )
}

function Deliveries({ lines }: { lines: readonly DeliveryLine[] }) {
  return (
    <ul className="mt-2 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
      {lines.map((line) => (
        <li key={line.id}>
          <details className="px-4 py-3">
            <summary className="cursor-pointer text-base text-ink">
              <span className="font-semibold">{line.title}</span> to {line.to}
              <span className="block text-sm text-ink-muted">
                <span className={line.isProblem ? 'font-medium text-danger-ink' : undefined}>{line.statusLabel}</span> {line.whenLabel}
              </span>
            </summary>
            {line.problem ? <p className="mt-2 text-sm text-ink-muted">{line.problem}</p> : null}
            <p className="mt-2 text-base font-medium text-ink">{line.subject}</p>
            <p className="mt-1 max-w-prose text-base break-words whitespace-pre-line text-ink">{line.body}</p>
          </details>
        </li>
      ))}
    </ul>
  )
}
