import type { z } from 'zod'

import { fieldErrorsFrom } from '@/lib/field-errors'
import { err } from '@/lib/result'

/** `values` echoes what was typed, because React resets a form after its action runs. */
export type FormState = {
  attempt?: number
  done?: string
  error?: { message: string; fields?: Record<string, string> }
  values?: Readonly<Record<string, string>>
}

export function typedValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [key, value] of formData) {
    if (typeof value === 'string' && !key.startsWith('$')) values[key] = value
  }
  return values
}

export function invalid(error: z.ZodError) {
  return err({
    code: 'VALIDATION_FAILED',
    message: 'Check the highlighted fields and try again.',
    fields: fieldErrorsFrom(error),
  })
}
