'use client'

// PUBLISH / UNPUBLISH, on the article the owner is already reading.
//
// 'use client' IS JUSTIFIED, narrowly: `useFormStatus` drives the pending label, because publishing is
// the write whose effect the owner cannot see on this screen — it changes what appears on every crew
// tablet. A button that looks idle after a tap invites a second tap.
//
// WITHOUT JAVASCRIPT BOTH STILL WORK. These are native form POSTs to Server Actions (ADR-0002), so the
// no-JS path is a full page navigation and a re-render with the new state. The hook degrades to "no
// pending label", which is the right thing to lose.
//
// NO confirm() ON EITHER. Publishing is not destructive and unpublishing is one tap to reverse — the
// same reasoning visit-schedule-actions.tsx applies to reschedule. The emphasis goes into the copy
// instead, because unpublish's consequence is invisible from here: an article disappearing from the
// tablets is not something the office would notice going wrong.

import { useFormStatus } from 'react-dom'

import { submitInfoPublishForm } from '@/actions/info'
import { Button } from '@/components/ui/button'

function SubmitButton({
  children,
  variant,
  pendingLabel,
}: {
  children: React.ReactNode
  variant: 'accent' | 'outline'
  pendingLabel: string
}) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} size="lg" disabled={pending}>
      {pending ? pendingLabel : children}
    </Button>
  )
}

export function InfoPublishControls({
  articleId,
  status,
}: {
  /** The row id, not the slug: the actions take an id, and re-resolving a slug server-side would be a
   *  second lookup path that could disagree with the one the page already did. */
  articleId: string
  status: 'draft' | 'published'
}) {
  const isPublished = status === 'published'

  return (
    <form action={submitInfoPublishForm} className="contents">
      {/* Re-parsed as a uuid server-side rather than trusted: a hidden input is exactly as trustworthy
          as a query parameter (ADR-0002). */}
      <input type="hidden" name="id" value={articleId} />
      {/* WHICH DIRECTION, sent explicitly rather than inferred from current state on the server. A
          server that re-read the status and toggled it would race a second tab: two taps a second apart
          would publish and then immediately unpublish, and the owner would see it flick back with no
          explanation. Stating the intent makes a duplicate submit idempotent instead. */}
      <input type="hidden" name="intent" value={isPublished ? 'unpublish' : 'publish'} />
      {isPublished ? (
        <SubmitButton variant="outline" pendingLabel="Taking it down…">
          Unpublish
        </SubmitButton>
      ) : (
        <SubmitButton variant="accent" pendingLabel="Publishing…">
          Publish
        </SubmitButton>
      )}
    </form>
  )
}
