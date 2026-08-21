import { type VariantProps, cva } from 'class-variance-authority'
import Link from 'next/link'
import { cn } from '@/lib/utils'

// A plain <button> with variants — no Radix Slot, no forwardRef ceremony. React 19 passes
// `ref` as a normal prop, and every variant here renders a real semantic button or is
// composed as an <a> by the caller, so the polymorphic `asChild` escape hatch buys nothing
// and costs a dependency.
//
// SIZE IS THE ACCESSIBILITY CONTRACT. `field` and `field-lg` are the only sizes permitted
// on a crew screen: they hit the 48px / 64px minimums from docs/standards.md via the
// --spacing-touch tokens rather than a hand-typed pixel value.
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-ink hover:bg-primary-hover',
        // The hi-vis slab. One per screen, on the action that commits work.
        accent: 'bg-accent text-accent-ink hover:bg-accent-hover',
        outline:
          'border-2 border-hairline-strong bg-surface text-ink hover:border-primary hover:text-primary',
        // Field secondary: solid surface rather than an outline, because a 1px outline
        // disappears in direct sun.
        surface: 'bg-surface text-ink hover:bg-sunken',
        ghost: 'text-ink-muted hover:bg-sunken hover:text-ink',
        danger: 'border-2 border-danger bg-transparent text-danger-ink hover:bg-danger-soft',
        warn: 'border-2 border-skipped bg-transparent text-skipped-ink hover:bg-skipped-soft',
      },
      size: {
        sm: 'h-8 px-2.5 text-xs',
        md: 'h-9 px-3 text-sm',
        lg: 'h-11 px-5 text-base',
        field: 'min-h-touch px-4 text-base',
        'field-lg': 'min-h-touch-xl px-5 text-lg',
        icon: 'size-9',
        'icon-field': 'size-touch',
      },
      block: { true: 'w-full', false: '' },
    },
    defaultVariants: { variant: 'outline', size: 'md', block: false },
  },
)

export type ButtonProps = React.ComponentProps<'button'> & VariantProps<typeof buttonVariants>

export function Button({ className, variant, size, block, type, ...props }: ButtonProps) {
  return (
    <button
      // Defaulting to "button" rather than the HTML default "submit": a button inside a form
      // that was meant to open a dialog must not submit it.
      type={type ?? 'button'}
      className={cn(buttonVariants({ variant, size, block }), className)}
      {...props}
    />
  )
}

export type LinkButtonProps = React.ComponentProps<typeof Link> & VariantProps<typeof buttonVariants>

/**
 * A NAVIGATION control that looks like a button. Separate component rather than shadcn's
 * `asChild` polymorphism, because the distinction is semantic and not cosmetic: middle-click,
 * cmd-click, "open in new tab", and the screen-reader announcement "link" versus "button" all
 * depend on the element actually being an anchor. A <button> that navigates breaks all four.
 */
export function LinkButton({ className, variant, size, block, ...props }: LinkButtonProps) {
  return (
    <Link className={cn(buttonVariants({ variant, size, block }), className)} {...props} />
  )
}

export { buttonVariants }
