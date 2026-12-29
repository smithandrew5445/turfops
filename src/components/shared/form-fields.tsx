'use client'

// The office and public forms' shared pieces. 'use client' for `useFormStatus` and the props that
// carry an action's state; every form still posts without JavaScript.

import { useId } from 'react'
import { useFormStatus } from 'react-dom'

import type { FormState } from '@/actions/form-state'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export const CONTROL =
  'w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 text-base text-ink aria-invalid:border-danger'

/** A label, its control and its error, wired together. What was typed wins over what is saved. */
export function Field({
  state,
  name,
  label,
  saved,
  kind = 'text',
  options,
  hint,
  className,
  rows = 3,
  ...input
}: {
  state: FormState
  name: string
  label: string
  saved?: string | null
  kind?: 'text' | 'textarea' | 'select'
  options?: readonly { value: string; label: string }[]
  hint?: string
  className?: string
  rows?: number
} & Pick<React.ComponentProps<'input'>, 'type' | 'inputMode' | 'autoComplete' | 'required'>) {
  const id = useId()
  const error = state.error?.fields?.[name]
  const described = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')
  const shared = {
    id,
    name,
    defaultValue: state.values?.[name] ?? saved ?? '',
    'aria-invalid': error ? true : undefined,
    'aria-describedby': described || undefined,
  } as const

  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {kind === 'textarea' ? (
        <textarea {...shared} rows={rows} className={cn(CONTROL, 'mt-1 py-2')} />
      ) : kind === 'select' ? (
        <select {...shared} className={cn(CONTROL, 'mt-1 h-11')}>
          {options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input {...shared} {...input} className={cn(CONTROL, 'mt-1 h-11')} />
      )}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-sm font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export const optionsFrom = <T extends string>(values: readonly T[], labels: Readonly<Record<T, string>>) =>
  values.map((value) => ({ value, label: labels[value] }))

/** Always in the page, so a screen reader hears the message when it fills. */
export function FormError({ state }: { state: FormState }) {
  return (
    <div role="alert">
      {state.error ? (
        <p className="rounded-sm border-2 border-danger bg-danger-soft px-3 py-2 text-base font-medium text-danger-ink">
          {state.error.message}
        </p>
      ) : null}
    </div>
  )
}

/** The quiet half of `FormError`: what just worked. */
export function FormDone({ state }: { state: FormState }) {
  return (
    <div role="status">{state.done ? <p className="text-base font-medium text-ink">{state.done}</p> : null}</div>
  )
}

export function Submit({ label, variant = 'accent' }: { label: string; variant?: 'accent' | 'outline' }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} size="lg" disabled={pending}>
      {pending ? 'Saving…' : label}
    </Button>
  )
}

export const LEGEND = 'lettering text-2xl leading-tight font-bold text-ink'
