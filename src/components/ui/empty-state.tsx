import { cn } from '@/lib/utils'

// An empty state without the action that fills it is the most common reason a portfolio
// demo looks unfinished (palette non-negotiable #1), so `action` is a REQUIRED prop. If a
// screen genuinely has no way to fill itself, that is a product bug worth surfacing.

export type EmptyStateProps = {
  /** Line-art glyph, decorative — the caller passes it already aria-hidden. */
  icon?: React.ReactNode
  title: string
  /** Says what belongs here, in trade vocabulary — never "No items found". */
  description: string
  action: React.ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      {icon ? <div className="mb-3 text-ink-subtle">{icon}</div> : null}
      <p className="font-display text-base font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-ink-muted">{description}</p>
      <div className="mt-5">{action}</div>
    </div>
  )
}
