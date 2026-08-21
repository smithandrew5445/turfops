import { cn } from '@/lib/utils'

// THE FIRST FORM CONTROL IN THE DESIGN SYSTEM. Added for TURF-021, built to be the one every
// later form uses rather than a one-off for the sign-in page.
//
// The label is a REQUIRED prop and is always rendered visibly. Not optional, not a placeholder:
// placeholder-as-label disappears the moment a character is typed, which is precisely when
// someone in gloves and glare needs to check which box they are in. `htmlFor`/`id` are wired
// here so no caller can forget the association (docs/standards.md § Accessibility: semantic HTML
// first, ARIA only when it is not enough).
//
// `min-h-touch` on the input, not a font-size guess. 48px is field-scout's floor and it comes
// from the --spacing-touch token, so this control cannot drift from the buttons beside it.

type TextFieldProps = Omit<React.ComponentProps<'input'>, 'id' | 'className'> & {
  id: string
  label: string
  /** Rendered under the label, before the input — guidance, never an error. */
  hint?: string
  /** Ties the input to a form-level error region so the message is announced, not just shown. */
  describedBy?: string
  /** Marks the control invalid for assistive tech without colouring it as the only signal. */
  isInvalid?: boolean
  className?: string
}

export function TextField({
  id,
  label,
  hint,
  describedBy,
  isInvalid = false,
  className,
  ...props
}: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined

  // Joined rather than nested: aria-describedby takes a space-separated ID list, and a control
  // can legitimately point at both its own hint and the form's shared error region.
  const described = [hintId, describedBy].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      <input
        id={id}
        // `aria-invalid` rather than a red border alone. Colour is never the only carrier of
        // meaning — the message itself is in a live region above the form.
        aria-invalid={isInvalid || undefined}
        aria-describedby={described}
        className={cn(
          // 18px text (`text-lg`) rather than the office 14px: this is read on a tablet at
          // arm's length in sunlight. Solid surface with a 2px border, because a 1px hairline
          // is invisible in direct sun (the same reason `variant="surface"` exists on Button).
          'min-h-touch w-full rounded-sm border-2 bg-surface px-3.5 text-lg text-ink',
          'placeholder:text-ink-subtle',
          isInvalid ? 'border-danger' : 'border-hairline-strong',
        )}
        {...props}
      />
    </div>
  )
}
