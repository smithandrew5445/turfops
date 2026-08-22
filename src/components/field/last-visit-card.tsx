import Image from 'next/image'
import type { LastVisitContext } from './field-view-model'

// Last visit's note and photos. The foreman's actual first question at a property is "what did
// we find here last time" — the sprinkler head someone flagged two weeks ago is why this card
// exists, and it is why crew notes are worth capturing at all.
//
// Server Component. Photos link out at full resolution rather than opening a lightbox: a plain
// anchor hands off to the OS image viewer, which pinch-zooms better than anything worth
// shipping and costs no JavaScript.
export function LastVisitCard({ lastVisit }: { lastVisit: LastVisitContext }) {
  const headingId = 'last-visit-heading'
  return (
    <section
      aria-labelledby={headingId}
      className="rounded-lg border border-hairline bg-surface p-4"
    >
      <h2
        id={headingId}
        className="font-display text-sm font-bold tracking-wide text-ink-muted uppercase"
      >
        Last visit — {lastVisit.dateLabel}
      </h2>
      {lastVisit.crewNote ? (
        <p className="mt-1.5 text-lg leading-snug text-ink">“{lastVisit.crewNote}”</p>
      ) : (
        <p className="mt-1.5 text-base text-ink-muted">No note left last visit.</p>
      )}
      {lastVisit.photos.length > 0 ? (
        <ul className="mt-2.5 flex flex-wrap gap-2">
          {/* Unsignable photos are dropped, not rendered with an empty src — that makes the browser
              re-request the whole document, which on a crew tablet on cell data is the last thing
              this screen should do. See the note in src/db/queries/properties.ts. */}
          {lastVisit.photos
            .filter((photo): photo is typeof photo & { url: string } => photo.url !== null)
            .map((photo) => (
            <li key={photo.id}>
              <a
                href={photo.url}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-md border border-hairline-strong"
              >
                <Image
                  src={photo.url}
                  alt={photo.alt}
                  width={80}
                  height={80}
                  className="size-20 object-cover"
                  unoptimized
                />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
