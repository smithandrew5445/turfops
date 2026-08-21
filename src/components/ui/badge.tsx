import { type VariantProps, cva } from 'class-variance-authority'
import { cn } from '@/lib/utils'

// Status colour is a TOKEN LOOKUP, not a per-screen decision, so a skipped visit is the
// same amber in the office feed and on the crew tablet. `tone` names the domain concept
// (docs/domain-rules.md §1 statuses and §4 divisions), never the colour.
const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-sm border font-display font-semibold tracking-wide uppercase',
  {
    variants: {
      tone: {
        complete: 'border-complete/40 bg-complete-soft text-complete-ink',
        skipped: 'border-skipped/50 bg-skipped-soft text-skipped-ink',
        snow: 'border-snow/40 bg-snow-soft text-snow-ink',
        landscape: 'border-landscape/40 bg-landscape-soft text-landscape-ink',
        idle: 'border-hairline-strong bg-idle-soft text-idle-ink',
        danger: 'border-danger/50 bg-danger-soft text-danger-ink',
        // Solid hi-vis: the division badge on the current field job, where it is the
        // brightest thing on the screen and reads at arm's length.
        accent: 'border-transparent bg-accent text-accent-ink',
      },
      size: {
        sm: 'px-1.5 py-0.5 text-[0.6875rem]',
        md: 'px-2 py-0.5 text-xs',
        lg: 'px-2.5 py-1 text-sm',
      },
    },
    defaultVariants: { tone: 'idle', size: 'md' },
  },
)

export type BadgeProps = React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>

export function Badge({ className, tone, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size }), className)} {...props} />
}

export { badgeVariants }
