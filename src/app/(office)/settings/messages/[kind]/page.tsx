import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { submitResetMessageForm } from '@/actions/settings'
import { requirePermission } from '@/auth/guard'
import { MessageForm } from '@/components/office/settings-forms'
import { Button } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { db } from '@/db/client'
import { getMessages } from '@/db/queries/messages'
import { fillBlanks, isMessageKind, MESSAGES, SAMPLE_VALUES } from '@/lib/messages'
import { getSettings } from '@/messaging/outbox'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../../../leads/lead-page-shell'

export const metadata: Metadata = { title: `Edit a message — ${brand.name}` }

export default async function MessagePage({ params }: { params: Promise<{ kind: string }> }) {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  const { kind } = await params
  if (!isMessageKind(kind)) notFound()
  const message = (await getMessages({ role: auth.data.role })).find((item) => item.kind === kind)
  if (message === undefined) notFound()

  const settings = await getSettings(db)
  const { title, when, blanks, waitUnit } = MESSAGES[kind]
  const sample = { ...SAMPLE_VALUES, 'business name': settings.name, 'business phone': settings.phone ?? SAMPLE_VALUES['business phone'] }

  return (
    <>
      <BackLink href="/settings">Settings</BackLink>
      <h1 className={PAGE_TITLE}>{title}</h1>
      <p className="mt-2 text-base text-ink-muted">Goes out {when}.</p>
      <div className="mt-6 grid items-start gap-8 lg:grid-cols-2">
        <div>
          <MessageForm kind={kind} message={message} waitUnit={waitUnit} />
          {message.isEdited ? (
            <form action={submitResetMessageForm} className="mt-3">
              <input type="hidden" name="kind" value={kind} />
              <Button type="submit" variant="ghost" size="lg">Go back to the original wording</Button>
            </form>
          ) : null}
        </div>
        <div className="space-y-6">
          <section aria-labelledby="preview">
            <h2 id="preview" className="lettering text-2xl leading-tight font-bold text-ink">What they’ll see</h2>
            <p className="text-sm text-ink-muted">With made-up details, as last saved.</p>
            <div className="mt-2 rounded-md border border-hairline-strong bg-surface p-4">
              <p className="border-b border-hairline pb-2 text-base font-semibold text-ink">{fillBlanks(message.subject, sample)}</p>
              <p className="mt-3 text-base break-words whitespace-pre-line text-ink">{fillBlanks(message.body, sample)}</p>
            </div>
          </section>
          <section aria-labelledby="blanks">
            <h2 id="blanks" className="text-base font-semibold text-ink">Blanks we fill in for you</h2>
            <p className="text-sm text-ink-muted">Type them with the square brackets, anywhere in the message.</p>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-base text-ink">
              {blanks.map((blank) => <li key={blank}>[{blank}]</li>)}
            </ul>
          </section>
        </div>
      </div>
    </>
  )
}
