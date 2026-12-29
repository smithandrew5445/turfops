import type { Metadata } from 'next'

import { connectionSummary } from '@/accounting/connection-summary'
import { getConnection } from '@/accounting/quickbooks'
import { submitDisconnectForm } from '@/actions/quickbooks'
import { requirePermission } from '@/auth/guard'
import { ConnectorPassword } from '@/components/office/quickbooks-forms'
import { Button } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { db } from '@/db/client'
import { isDemoMode } from '@/lib/demo/demo-mode'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../../leads/lead-page-shell'

export const metadata: Metadata = { title: `QuickBooks — ${brand.name}` }

const H2 = 'lettering text-2xl leading-tight font-bold text-ink'
const DOWNLOAD = 'https://quickbooks.intuit.com/learn-support/en-us/help-article/install-products/set-quickbooks-web-connector/L4Vp7VI44_US_en_US'

export default async function QuickbooksPage() {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  const connection = await getConnection(db)
  const { isConnected, isTrouble, label } = connectionSummary(connection)
  const hasWorked = connection?.lastCheckedAt != null

  return (
    <div className="max-w-3xl">
      <BackLink href="/settings">Settings</BackLink>
      <h1 className={PAGE_TITLE}>QuickBooks Desktop</h1>
      <p className="mt-3 max-w-prose text-base text-ink">
        Your unpaid invoices come in from QuickBooks by themselves. When you record a payment there, the reminders stop here. We only
        read from QuickBooks, and never change anything in it.
      </p>

      {isConnected ? (
        <div className={`mt-5 rounded-md border-2 p-4 ${isTrouble ? 'border-danger bg-danger-soft' : 'border-hairline-strong bg-surface'}`}>
          <p className={`text-lg font-semibold ${isTrouble ? 'text-danger-ink' : 'text-ink'}`}>{label}</p>
          {hasWorked && !isTrouble ? (
            <p className="mt-1 text-base text-ink">It checks every 30 minutes while QuickBooks and the Web Connector are open.</p>
          ) : null}
          {connection?.lastProblem ? (
            <p className="mt-1 text-base text-ink">
              Your invoices here are as they were. On that computer, open QuickBooks, then press Update Selected in the Web Connector.
            </p>
          ) : null}
        </div>
      ) : null}

      {isDemoMode() ? (
        <p className="mt-5 max-w-prose rounded-md border border-hairline-strong bg-surface p-4 text-base font-medium text-ink">
          This is the public demo, so real books can’t be connected to it. These are the steps on your own copy.
        </p>
      ) : null}

      {hasWorked ? (
        <details className="mt-6">
          <summary className={`${H2} cursor-pointer`}>Set it up again, or on another computer</summary>
          <Steps isConnected={isConnected} />
        </details>
      ) : (
        <section aria-labelledby="setup" className="mt-6">
          <h2 id="setup" className={H2}>Set it up once</h2>
          <p className="mt-1 text-base text-ink-muted">Do this on the Windows computer that has QuickBooks.</p>
          <Steps isConnected={isConnected} />
        </section>
      )}

      {isConnected ? (
        <section aria-labelledby="disconnect" className="mt-8">
          <h2 id="disconnect" className={H2}>Disconnect</h2>
          <p className="mt-1 mb-3 max-w-prose text-base text-ink">
            Invoices already here stay, and you mark them paid yourself. QuickBooks isn’t affected.
          </p>
          <form action={submitDisconnectForm}>
            <Button type="submit" variant="outline" size="lg">Disconnect QuickBooks</Button>
          </form>
        </section>
      ) : null}
    </div>
  )
}

function Steps({ isConnected }: { isConnected: boolean }) {
  return (
    <ol className="mt-3 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
      <Step number={1} title="Get the QuickBooks Web Connector">
        <p>
          It’s a free program from the makers of QuickBooks. Search the Start menu for “Web Connector” first, because you may already have it.
          If not,{' '}
          <a href={DOWNLOAD} target="_blank" rel="noreferrer" className="underline underline-offset-4">download it from Intuit</a>.
        </p>
      </Step>
      <Step number={2} title="Make a password">
        <ConnectorPassword isConnected={isConnected} />
      </Step>
      <Step number={3} title="Download the connection file and open it">
        {isConnected ? (
          <>
            <p>Open QuickBooks first, with your company file, signed in as the Admin. Then double-click the file you downloaded. If it won’t open, start the Web Connector, choose File, then Add an Application, and pick it there.</p>
            {/* A plain link: this is a file, and the router would try to show it as a page. */}
            <a
              href="/settings/quickbooks/connection-file"
              download
              className="mt-3 inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
            >
              Download the connection file
            </a>
          </>
        ) : (
          <p className="text-ink-muted">Make a password first, and the file will be here.</p>
        )}
      </Step>
      <Step number={4} title="Say yes to QuickBooks">
        <p>
          QuickBooks asks whether {brand.name} may read your company file. Choose “Yes, whenever this QuickBooks company file is open”, then Continue.
        </p>
      </Step>
      <Step number={5} title="Turn it on in the Web Connector">
        <p>
          Paste the password next to {brand.name}, press Enter, and say yes to saving it. Tick the box beside {brand.name}, tick Auto-Run, and press Update Selected.
        </p>
        <p className="mt-2">Then come back and reload this page. It will say when it last checked.</p>
      </Step>
    </ol>
  )
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 px-4 py-4">
      <span aria-hidden="true" className="lettering text-3xl leading-none font-bold text-ink-muted">{number}</span>
      <div className="text-base text-ink">
        <h3 className="mb-1 text-lg font-semibold">{title}</h3>
        {children}
      </div>
    </li>
  )
}
