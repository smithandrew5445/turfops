'use client'

// THE ARTICLE FORM — create and edit, one component (Slice 3).
//
// 'use client' IS JUSTIFIED: `useActionState` keeps the typed values and field errors across a failed
// attempt, which on a body the owner just spent ten minutes writing is not a nicety — losing it is the
// thing that stops them writing a second article.
//
// WITHOUT JAVASCRIPT IT STILL SUBMITS. A native form POST to a Server Action (ADR-0002), every field
// rendered unconditionally so nothing required is ever hidden. The hook degrades to "no inline errors".
//
// A PLAIN <textarea>, DELIBERATELY, AND THIS IS THE DESIGN RATHER THAN A SHORTCUT.
//
// The author is a busy owner, often on a phone in a truck cab. A WYSIWYG toolbar there is a genuinely
// bad experience — one thumb fighting a floating format bar — and it would mean storing HTML, which
// makes a sanitizer the whole security of the feature. A textarea works with the on-screen keyboard, has
// no focus fights, and adds no dependency. The formatting help below it is what closes the gap: the
// supported syntax is four things people already type into a notes app.
//
// Monospace, like the crew-notes field, and for the same reason: procedures carry codes and measurements
// where a 1, a 7 and an l must be distinguishable.

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitInfoArticleForm, type InfoArticleFormState } from '@/actions/info'
import {
  INFO_AUDIENCES,
  INFO_AUDIENCE_HINT,
  INFO_AUDIENCE_LABEL,
  INFO_VIDEO_PROVIDERS,
} from '@/actions/info.schema'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type InfoArticleFormValues = {
  id: string
  categoryId: string
  title: string
  summary: string
  body: string
  audience: 'all' | 'crew' | 'office'
  sortOrder: string
  isOfflinePinned: boolean
  videoProvider: 'youtube' | 'vimeo' | ''
  videoId: string
}

export type InfoCategoryOption = { id: string; name: string }

function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

function SaveButton({ isEdit }: { isEdit: boolean }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="lg" disabled={pending}>
      {pending ? 'Saving…' : isEdit ? 'Save changes' : 'Save as draft'}
    </Button>
  )
}

export function InfoArticleForm({
  article,
  categories,
}: {
  /** Undefined on create. */
  article?: InfoArticleFormValues
  categories: readonly InfoCategoryOption[]
}) {
  const [state, formAction] = useActionState<InfoArticleFormState, FormData>(
    submitInfoArticleForm,
    {},
  )

  const isEdit = article !== undefined
  const result = state.result
  const fields = result !== undefined && !result.ok ? (result.error.fields ?? {}) : {}
  const formError = result !== undefined && !result.ok && result.error.fields === undefined
    ? result.error.message
    : undefined

  return (
    <form action={formAction} className="mt-6 max-w-2xl space-y-5">
      {isEdit ? <input type="hidden" name="id" value={article.id} /> : null}

      {/* The form-level error, by id rather than role="alert": Next injects its own element with
          role="alert" for route announcements, so a role selector matches two things. */}
      {formError === undefined ? null : (
        <div
          id="info-form-error"
          role="alert"
          aria-live="assertive"
          className="rounded-md border border-danger/50 bg-danger-soft px-4 py-3 text-sm font-medium text-danger-ink"
        >
          {formError}
        </div>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="info-title"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          Title
        </label>
        <p id="info-title-hint" className="text-sm text-ink-muted">
          What a crew member would call it. “End of day shop lockdown”, not “Closing Procedures v2”.
        </p>
        <input
          id="info-title"
          name="title"
          type="text"
          required
          maxLength={160}
          defaultValue={article?.title ?? ''}
          aria-invalid={fields.title !== undefined || undefined}
          aria-describedby={
            [fields.title ? 'info-title-error' : undefined, 'info-title-hint']
              .filter(Boolean)
              .join(' ') || undefined
          }
          className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base text-ink"
        />
        <FieldError id="info-title-error" message={fields.title} />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="info-summary"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          One-line summary <span className="font-normal text-ink-muted">(optional)</span>
        </label>
        <p id="info-summary-hint" className="text-sm text-ink-muted">
          Shows under the title in the list. Leave it blank if the title says it already.
        </p>
        <input
          id="info-summary"
          name="summary"
          type="text"
          maxLength={240}
          defaultValue={article?.summary ?? ''}
          aria-describedby="info-summary-hint"
          className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base text-ink"
        />
        <FieldError id="info-summary-error" message={fields.summary} />
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="info-category"
            className="block font-display text-sm font-bold tracking-wide text-ink"
          >
            Category
          </label>
          <select
            id="info-category"
            name="categoryId"
            required
            defaultValue={article?.categoryId ?? categories[0]?.id ?? ''}
            aria-invalid={fields.categoryId !== undefined || undefined}
            className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base text-ink"
          >
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <FieldError id="info-category-error" message={fields.categoryId} />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="info-sort"
            className="block font-display text-sm font-bold tracking-wide text-ink"
          >
            Order in the category
          </label>
          <p id="info-sort-hint" className="text-sm text-ink-muted">
            Lower numbers first. Leave at 0 if it does not matter.
          </p>
          <input
            id="info-sort"
            name="sortOrder"
            type="number"
            min={0}
            max={9999}
            step={1}
            defaultValue={article?.sortOrder ?? '0'}
            aria-describedby="info-sort-hint"
            className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base tabular-nums text-ink"
          />
          <FieldError id="info-sort-error" message={fields.sortOrder} />
        </div>
      </div>

      {/* THE BODY. Eight rows minimum and monospace — see the module note. */}
      <div className="space-y-1.5">
        <label
          htmlFor="info-body"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          The article
        </label>
        <textarea
          id="info-body"
          name="body"
          rows={16}
          maxLength={40_000}
          defaultValue={article?.body ?? ''}
          aria-invalid={fields.body !== undefined || undefined}
          aria-describedby={
            [fields.body ? 'info-body-error' : undefined, 'info-body-help'].filter(Boolean).join(' ')
          }
          className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 font-mono text-sm leading-relaxed text-ink"
        />
        <FieldError id="info-body-error" message={fields.body} />

        {/* THE FORMATTING HELP IS PART OF THE FEATURE, not documentation. The supported set is small
            enough to state in five lines, and stating it is what makes a plain textarea usable — an
            author who does not know `1.` makes a numbered list writes a paragraph instead. */}
        <div
          id="info-body-help"
          className="rounded-md border border-hairline bg-sunken px-4 py-3 text-sm text-ink-muted"
        >
          <p className="font-semibold text-ink">Formatting</p>
          <ul className="mt-1.5 space-y-1">
            <li>
              <code className="font-mono">## A heading</code> — a section heading
            </li>
            <li>
              <code className="font-mono">1. Do this</code> — numbered steps, renumbered
              automatically
            </li>
            <li>
              <code className="font-mono">- A point</code> — a bulleted list
            </li>
            <li>
              <code className="font-mono">**important**</code> — bold
            </li>
            <li>A blank line starts a new paragraph. Web addresses become links on their own.</li>
          </ul>
          <p className="mt-2">
            Anything else is shown exactly as you type it, so nothing you write can break the page.
          </p>
        </div>
      </div>

      <fieldset className="space-y-3 rounded-md border border-hairline p-4">
        <legend className="px-1 font-display text-sm font-bold tracking-wide text-ink">
          Who sees it
        </legend>

        <div className="space-y-1.5">
          <label htmlFor="info-audience" className="sr-only">
            Audience
          </label>
          <select
            id="info-audience"
            name="audience"
            defaultValue={article?.audience ?? 'all'}
            className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base text-ink sm:w-auto"
          >
            {INFO_AUDIENCES.map((audience) => (
              <option key={audience} value={audience}>
                {INFO_AUDIENCE_LABEL[audience]}
              </option>
            ))}
          </select>
          {/* ALL THREE HINTS SHOWN, not just the selected one: this form ships no client JS beyond the
              action hook, and the consequence of "Office only" is the one an owner most needs to read
              BEFORE choosing rather than after. */}
          <ul className="space-y-0.5 text-sm text-ink-muted">
            {INFO_AUDIENCES.map((audience) => (
              <li key={audience}>
                <span className="font-medium text-ink">{INFO_AUDIENCE_LABEL[audience]}:</span>{' '}
                {INFO_AUDIENCE_HINT[audience]}
              </li>
            ))}
          </ul>
          <FieldError id="info-audience-error" message={fields.audience} />
        </div>

        <label className="flex min-h-touch items-start gap-3 rounded-md py-1">
          <input
            type="checkbox"
            name="isOfflinePinned"
            defaultChecked={article?.isOfflinePinned ?? false}
            className="mt-1 size-5 shrink-0 rounded border-hairline-strong"
          />
          <span>
            <span className="block font-medium text-ink">Save to the crew tablets</span>
            <span className="block text-sm text-ink-muted">
              Keeps a copy on the tablet so it opens with no signal. Use it for the few things needed
              in a dead zone — not everything, or the tablets fill up.
            </span>
          </span>
        </label>
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-hairline p-4">
        <legend className="px-1 font-display text-sm font-bold tracking-wide text-ink">
          Video <span className="font-normal text-ink-muted">(optional)</span>
        </legend>
        <p className="text-sm text-ink-muted">
          A video needs signal, so write the steps out as well — a crew in a dead zone gets the text
          and not the video.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="info-video-provider"
              className="block text-sm font-medium text-ink"
            >
              Where it is hosted
            </label>
            <select
              id="info-video-provider"
              name="videoProvider"
              defaultValue={article?.videoProvider ?? ''}
              aria-invalid={fields.videoProvider !== undefined || undefined}
              className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base text-ink"
            >
              <option value="">No video</option>
              {INFO_VIDEO_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {provider === 'youtube' ? 'YouTube' : 'Vimeo'}
                </option>
              ))}
            </select>
            <FieldError id="info-video-provider-error" message={fields.videoProvider} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="info-video-id" className="block text-sm font-medium text-ink">
              Video id
            </label>
            <input
              id="info-video-id"
              name="videoId"
              type="text"
              maxLength={64}
              defaultValue={article?.videoId ?? ''}
              placeholder="dQw4w9WgXcQ"
              aria-invalid={fields.videoId !== undefined || undefined}
              aria-describedby="info-video-id-hint"
              className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 font-mono text-sm text-ink"
            />
            <p id="info-video-id-hint" className="text-sm text-ink-muted">
              Just the id from the address, not the whole link.
            </p>
            <FieldError id="info-video-id-error" message={fields.videoId} />
          </div>
        </div>
      </fieldset>

      <div className={cn('flex flex-wrap items-center gap-3')}>
        <SaveButton isEdit={isEdit} />
        <p className="text-sm text-ink-muted">
          {isEdit
            ? 'Saving does not change whether it is published.'
            : 'Saves as a draft. Nothing reaches a crew until you publish it.'}
        </p>
      </div>
    </form>
  )
}
