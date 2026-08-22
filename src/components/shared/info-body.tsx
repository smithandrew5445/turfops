import { parseInfoBody, type InfoBlock, type InfoInline } from '@/domain/info/parse-body'
import { cn } from '@/lib/utils'

// THE ARTICLE BODY, RENDERED.
//
// Server Component — a pure function of a string, with no state and no interactivity.
//
// THIS FILE IS THE XSS BOUNDARY, AND IT HOLDS BY CONSTRUCTION RATHER THAN BY SANITIZING.
// `dangerouslySetInnerHTML` appears nowhere here and must never be added. Every piece of author text
// arrives as a React text child, which React escapes — so there is no code path from a stored article
// body to executable markup. That is a stronger guarantee than an allowlist, and it is why the parser
// returns an AST instead of an HTML string (see src/domain/info/parse-body.ts for the full argument).
//
// The one construct that can still carry a URL is a link, and the parser refuses anything that is not
// http(s) before it gets here.
//
// TWO DENSITIES, ONE COMPONENT, for the same reason StandingNotesPanel has them: the office record and
// the crew tablet must never drift into rendering the same procedure differently. `field` scales type
// up for arm's length in sunlight and opens the step spacing, because the failure mode on a tablet is
// a step read twice or skipped.

function Inline({ run }: { run: InfoInline }) {
  if (run.kind === 'strong') return <strong className="font-bold">{run.text}</strong>

  if (run.kind === 'link') {
    return (
      <a
        href={run.href}
        target="_blank"
        // `noreferrer` as well as `noopener`: an external link from a shop procedure should not leak
        // the internal URL it was clicked from.
        rel="noopener noreferrer"
        className="font-medium underline decoration-2 underline-offset-2"
      >
        {run.text}
      </a>
    )
  }

  return <>{run.text}</>
}

function Runs({ content }: { content: readonly InfoInline[] }) {
  return (
    <>
      {content.map((run, index) => (
        // Index keys are correct here and nowhere near a mutable list: this array is derived fresh from
        // the body text on every render, never reordered, and has no identity of its own.
        <Inline key={index} run={run} />
      ))}
    </>
  )
}

function Block({
  block,
  isField,
  imageFor,
}: {
  block: InfoBlock
  isField: boolean
  imageFor: (sortOrder: number) => React.ReactNode
}) {
  switch (block.kind) {
    case 'heading':
      // h3, not h2: the article's TITLE is the h2 on both screens, so a body heading is one level
      // below it. Skipping a level breaks the document outline a screen reader navigates by.
      return (
        <h3
          className={cn(
            'font-display font-bold tracking-tight text-ink',
            isField ? 'mt-6 text-xl' : 'mt-5 text-lg',
          )}
        >
          <Runs content={block.content} />
        </h3>
      )

    case 'paragraph':
      return (
        <p className={cn('text-ink', isField ? 'mt-3 text-lg leading-relaxed' : 'mt-3 text-base leading-relaxed')}>
          <Runs content={block.content} />
        </p>
      )

    case 'bullets':
      return (
        <ul
          className={cn(
            'mt-3 list-disc text-ink',
            isField ? 'space-y-2.5 pl-6 text-lg leading-snug' : 'space-y-1.5 pl-5 text-base',
          )}
        >
          {block.items.map((item, index) => (
            <li key={index}>
              <Runs content={item} />
            </li>
          ))}
        </ul>
      )

    case 'steps':
      return (
        // RENUMBERED BY THE BROWSER, not by the author's digits — an inserted step means another `1.`
        // in the source, and a procedure reading "1, 2, 2, 3" on a tablet reads as broken software.
        // `tabular` keeps the numbers from shifting the text as the list passes 9.
        <ol
          className={cn(
            'mt-3 list-decimal text-ink marker:font-bold marker:tabular-nums',
            isField ? 'space-y-3 pl-7 text-lg leading-snug' : 'space-y-2 pl-6 text-base',
          )}
        >
          {block.items.map((item, index) => (
            <li key={index}>
              <Runs content={item} />
            </li>
          ))}
        </ol>
      )

    case 'image':
      return <>{imageFor(block.sortOrder)}</>
  }
}

export type InfoBodyProps = {
  /** The markdown source, exactly as the author typed it. */
  body: string
  /** `field` scales type and spacing for gloves and sunlight. */
  density?: 'office' | 'field'
  /**
   * Resolves an `[image:N]` reference to something renderable.
   *
   * A callback rather than a row array because the caller owns URL signing (and, offline, the fact
   * that there is no URL to sign). Defaults to rendering NOTHING: increment 1 ships no upload path, so
   * an `[image:1]` an author typed hopefully must not become a broken-image icon — a broken image on a
   * procedure reads as lost content, where an absence reads as an article that has no picture.
   */
  imageFor?: (sortOrder: number) => React.ReactNode
  className?: string
}

export function InfoBody({ body, density = 'office', imageFor, className }: InfoBodyProps) {
  const blocks = parseInfoBody(body)
  const isField = density === 'field'
  const resolveImage = imageFor ?? (() => null)

  if (blocks.length === 0) {
    // A published article cannot be empty (`info_articles_published_has_body`), so this is the draft
    // case, and only the office can reach it. Saying so beats an empty panel that looks like a failed
    // load.
    return (
      <p className={cn('text-ink-muted', isField ? 'text-lg' : 'text-base', className)}>
        Nothing written yet.
      </p>
    )
  }

  return (
    <div className={cn(isField ? 'max-w-prose' : 'max-w-prose', className)}>
      {blocks.map((block, index) => (
        <Block key={index} block={block} isField={isField} imageFor={resolveImage} />
      ))}
    </div>
  )
}
