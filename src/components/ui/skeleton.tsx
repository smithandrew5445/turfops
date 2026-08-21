import { cn } from '@/lib/utils'

// A skeleton is a SHAPE, not a spinner (docs/standards.md § React and Next.js). Callers
// compose these to the same grid and line-heights as the real screen, so the layout does
// not jump when data lands — which is the whole reason to prefer them over a spinner.
//
// `aria-hidden` plus a single polite live region at the loading root: announcing forty
// individual placeholder rectangles to a screen reader is worse than announcing nothing.
export function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      aria-hidden="true"
      className={cn('skeleton-pulse rounded-sm bg-skeleton', className)}
      {...props}
    />
  )
}

/** Wraps a skeleton screen so assistive tech hears "Loading …" exactly once. */
export function LoadingRegion({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

/** A run of text lines whose widths vary, so it reads as prose rather than a bar chart. */
export function SkeletonText({
  lines = 3,
  className,
}: {
  lines?: number
  className?: string
}) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-9/12', 'w-2/3']
  return (
    <div className={cn('space-y-2', className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={`line-${i}`} className={cn('h-3', widths[i % widths.length])} />
      ))}
    </div>
  )
}
