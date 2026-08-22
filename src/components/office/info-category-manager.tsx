'use client'

// CATEGORY LIST AND THE ADD FORM, on one screen.
//
// 'use client' IS JUSTIFIED for the add form's `useActionState` — a rejected name ("a category with that
// name already exists") has to come back with the typed value intact, and that duplicate-name case is
// the one an owner actually hits.
//
// WITHOUT JAVASCRIPT everything still works: native form POSTs to Server Actions, every control
// rendered unconditionally. The hooks degrade to no inline errors and no pending labels.
//
// EDITING IS A ROW-LEVEL FORM, not a modal or a separate route. A category is a name and a number, so a
// route transition to change one of them is more ceremony than the edit deserves — and a modal would
// need focus management for a two-field form. Each row is its own tiny form that posts on Save.

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import {
  submitInfoCategoryForm,
  submitInfoCategoryRow,
  type InfoCategoryFormState,
} from '@/actions/info'
import { Button } from '@/components/ui/button'

export type InfoCategoryRow = {
  id: string
  name: string
  slug: string
  sortOrder: number
  isActive: boolean
  articleCount: number
}

function SubmitButton({
  children,
  pendingLabel,
  variant = 'outline',
}: {
  children: React.ReactNode
  pendingLabel: string
  variant?: 'accent' | 'outline'
}) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} size="md" disabled={pending}>
      {pending ? pendingLabel : children}
    </Button>
  )
}

export function InfoCategoryManager({ categories }: { categories: readonly InfoCategoryRow[] }) {
  const [state, formAction] = useActionState<InfoCategoryFormState, FormData>(
    submitInfoCategoryForm,
    {},
  )

  const result = state.result
  const fields = result !== undefined && !result.ok ? (result.error.fields ?? {}) : {}
  const formError =
    result !== undefined && !result.ok && result.error.fields === undefined
      ? result.error.message
      : undefined

  return (
    <div className="mt-6 max-w-2xl space-y-6">
      {/* ADD, FIRST. On an empty screen the add form is the only thing to do, and on a populated one the
          owner arriving here has almost always come to add rather than to reorder. */}
      <form
        action={formAction}
        className="space-y-3 rounded-md border border-hairline bg-surface p-4"
      >
        <h2 className="font-display text-sm font-bold tracking-wide text-ink">Add a category</h2>

        {formError === undefined ? null : (
          <div
            id="info-category-form-error"
            role="alert"
            aria-live="assertive"
            className="rounded-md border border-danger/50 bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink"
          >
            {formError}
          </div>
        )}

        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-48 flex-1 space-y-1">
            <label htmlFor="new-category-name" className="block text-sm font-medium text-ink">
              Name
            </label>
            <input
              id="new-category-name"
              name="name"
              type="text"
              required
              maxLength={80}
              placeholder="End of day"
              aria-invalid={fields.name !== undefined || undefined}
              aria-describedby={fields.name ? 'new-category-name-error' : undefined}
              className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base text-ink"
            />
            {fields.name === undefined ? null : (
              <p id="new-category-name-error" className="text-sm font-medium text-danger-ink">
                {fields.name}
              </p>
            )}
          </div>

          <div className="w-28 space-y-1">
            <label htmlFor="new-category-order" className="block text-sm font-medium text-ink">
              Order
            </label>
            <input
              id="new-category-order"
              name="sortOrder"
              type="number"
              min={0}
              max={9999}
              step={1}
              defaultValue={(categories.length + 1) * 10}
              className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-2 text-base tabular-nums text-ink"
            />
          </div>

          <div className="pt-6">
            <SubmitButton variant="accent" pendingLabel="Adding…">
              Add
            </SubmitButton>
          </div>
        </div>
        {/* The default order leaves gaps of ten, so inserting between two existing categories later does
            not need every row renumbered. */}
        <p className="text-sm text-ink-muted">
          The web address is made from the name and never changes afterwards, so a saved copy on a
          tablet keeps working.
        </p>
      </form>

      {categories.length === 0 ? (
        <p className="text-sm text-ink-muted">No categories yet.</p>
      ) : (
        <ul className="space-y-2">
          {categories.map((category) => (
            <li key={category.id}>
              {/* Each row is its own form, on the plain FormData action rather than the add form's
                  `useActionState` one — sharing that hook would put one row's error message under a
                  different row. See `submitInfoCategoryRow` for what that costs. */}
              <form
                action={submitInfoCategoryRow}
                className="flex flex-wrap items-end gap-3 rounded-md border border-hairline bg-surface px-4 py-3"
              >
                <input type="hidden" name="id" value={category.id} />

                <div className="min-w-40 flex-1 space-y-1">
                  <label
                    htmlFor={`cat-name-${category.id}`}
                    className="block text-xs font-medium text-ink-muted"
                  >
                    Name
                  </label>
                  <input
                    id={`cat-name-${category.id}`}
                    name="name"
                    type="text"
                    required
                    maxLength={80}
                    defaultValue={category.name}
                    className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-1.5 text-base text-ink"
                  />
                </div>

                <div className="w-20 space-y-1">
                  <label
                    htmlFor={`cat-order-${category.id}`}
                    className="block text-xs font-medium text-ink-muted"
                  >
                    Order
                  </label>
                  <input
                    id={`cat-order-${category.id}`}
                    name="sortOrder"
                    type="number"
                    min={0}
                    max={9999}
                    step={1}
                    defaultValue={category.sortOrder}
                    className="block w-full rounded-md border border-hairline-strong bg-surface px-3 py-1.5 text-base tabular-nums text-ink"
                  />
                </div>

                <label className="flex min-h-touch items-center gap-2 pb-1">
                  {/* A HIDDEN COMPANION SENDING 'false', because an unchecked checkbox sends NO key at
                      all — and on an EDIT that is indistinguishable from "leave it alone". Without this
                      the row could be activated but never retired. The schema's checkboxField reads any
                      present value as true except the literal 'false'. */}
                  <input type="hidden" name="isActive" value="false" />
                  <input
                    type="checkbox"
                    name="isActive"
                    value="true"
                    defaultChecked={category.isActive}
                    className="size-5 rounded border-hairline-strong"
                  />
                  <span className="text-sm text-ink">Showing</span>
                </label>

                <span className="pb-1.5 text-sm text-ink-muted tabular-nums">
                  {category.articleCount === 1 ? '1 article' : `${category.articleCount} articles`}
                </span>

                <div className="pb-0.5">
                  <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
                </div>
              </form>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
