import { cn } from '@/lib/utils'

// The one container in the system. Solid surface, visible hairline border, 3px radius, no
// shadow — the office screens stack a dozen of these and drop shadows would turn a dense
// record into soup. A card that needs elevation to be legible is a card on the wrong
// background.

export function Panel({ className, ...props }: React.ComponentProps<'section'>) {
  return (
    <section
      className={cn('rounded-md border border-hairline bg-surface', className)}
      {...props}
    />
  )
}

type PanelHeaderProps = React.ComponentProps<'div'> & {
  /** Rendered as the panel's accessible heading. */
  title: React.ReactNode
  /** Heading rank — the caller owns document outline, not this component. */
  as?: 'h2' | 'h3'
  action?: React.ReactNode
  /** Ties the heading to the region it labels for screen-reader navigation. */
  titleId?: string
}

export function PanelHeader({
  title,
  as: Heading = 'h2',
  action,
  titleId,
  className,
  ...props
}: PanelHeaderProps) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 border-b border-hairline px-4 py-2.5',
        className,
      )}
      {...props}
    >
      <Heading
        id={titleId}
        className="font-display text-sm font-semibold tracking-tight text-ink uppercase"
      >
        {title}
      </Heading>
      {action}
    </div>
  )
}

export function PanelBody({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('px-4 py-3', className)} {...props} />
}

export function PanelFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('border-t border-hairline px-4 py-2.5 text-xs text-ink-muted', className)}
      {...props}
    />
  )
}
