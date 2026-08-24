import { BookOpen, LockKeyhole, WifiOff } from 'lucide-react'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getInfoIndex } from '@/db/queries/info'

// THE CREW BINDER — the shop's procedures, on the tablet (Slice 3).
//
// WHY THIS LIVES UNDER `/today` AND NOT AT `/info`. Two route groups cannot both own `/info` (a
// build-time collision), so the reader and the author need different paths. Putting the crew reader
// inside `/today` buys three things at once:
//
//   1. `src/lib/auth/route-policy.ts` needs NO EDIT. `FIELD_PREFIXES = ['/today']` already matches
//      `/today/info/...` through its `startsWith` arm, so crew is allowed and office is allowed too (a
//      working owner runs a route). Zero changes to the authorization surface is worth a slightly less
//      pretty URL, in a file whose own comments explain how one refactor of a `startsWith` could become
//      a total bypass.
//   2. The service worker's caching stays scoped inside `/today`, so its "a new office route is
//      excluded by default" property survives intact.
//   3. The field shell — `.scheme-field`, near-black and high contrast — is already the layout here.
//
// Server Component. Nothing on this screen is interactive.
//
// PLAIN <a>, NOT <Link>, AND THAT IS LOAD-BEARING RATHER THAN A STYLE CHOICE. A `<Link>` does a soft
// navigation: React fetches an RSC payload, and the service worker refuses to cache RSC by design —
// that refusal is what keeps office revenue off a crew tablet. So an offline crew tapping a Link to a
// pinned, cached article would get a failed navigation while a perfectly good document sat in
// CacheStorage. The cache would be provably populated and functionally useless, and it would pass every
// online test. A plain anchor issues a real document request the worker can answer.

export const metadata: Metadata = {
  title: `Shop info — ${brand.name}`,
}

export default async function FieldInfoIndexPage() {
  // `info:read` rather than a visit permission: the binder is shop content, not a dispatched row, so
  // there is nothing to scope it by. It is the one crew read that is not row-scoped.
  const auth = await requirePermission('info:read')

  if (!auth.ok) {
    return (
      <main id="field-main" className="px-4 py-6">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-10" />}
          title="You’re signed out"
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </main>
    )
  }

  const categories = await getInfoIndex({ role: auth.data.role })

  return (
    <main id="field-main" className="px-4 py-5">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Shop info</h1>
        {/* Back to the route, because that is where a crew came from and where they are going. A
            64px-tall target, matching the field screen's other primary affordances. */}
        <a
          href="/today"
          className="min-h-touch inline-flex items-center rounded-md px-3 py-2 text-base font-semibold text-ink underline decoration-hairline-strong underline-offset-2"
        >
          Today’s route
        </a>
      </div>

      {categories.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            icon={<BookOpen aria-hidden="true" className="size-10" />}
            title="Nothing here yet"
            description="Shop procedures and how-tos will show up here once the office writes them."
            action={
              // The way out is the route, not a create button: a crew member cannot author, and
              // offering them an action they lack the permission for is a wall dressed as an
              // affordance. Plain anchor for the module note's reason (RSC is never cached).
              <a
                href="/today"
                className="inline-flex min-h-touch-lg items-center rounded-md bg-accent px-5 text-lg font-bold text-accent-ink"
              >
                Back to today’s route
              </a>
            }
          />
        </div>
      ) : (
        <div className="mt-5 space-y-7">
          {categories.map((category) => (
            <section key={category.slug} aria-labelledby={`cat-${category.slug}`}>
              <h2
                id={`cat-${category.slug}`}
                className="font-display text-sm font-bold tracking-wide text-ink-muted uppercase"
              >
                {category.name}
              </h2>
              <ul className="mt-2 space-y-2">
                {category.articles.map((article) => (
                  <li key={article.slug}>
                    <a
                      href={`/today/info/${article.slug}`}
                      // min-h-touch-lg: this is a gloved tap on a moving tablet, and the 48px floor is
                      // docs/standards.md's hard minimum rather than a target.
                      className="flex min-h-touch-lg flex-col justify-center rounded-md border border-hairline bg-surface px-4 py-3"
                    >
                      <span className="text-lg font-semibold leading-snug text-ink">
                        {article.title}
                      </span>
                      {article.summary === null ? null : (
                        <span className="mt-0.5 text-sm text-ink-muted">{article.summary}</span>
                      )}
                      {/* WHICH ONES WORK IN A DEAD ZONE (Slice 3). Without this, pinning is a setting
                          with no visible effect until the moment it matters — and a crew who does not
                          know which procedures they can still read at the back of a property has to
                          find out by losing signal and trying.

                          "Saved on this device" is the same wording the action bar uses for a queued
                          write, and deliberately: it is a true claim about STORAGE, not a promise
                          about the network, and the crew has already learned what it means.

                          HONEST ABOUT ITS LIMIT. It says saved, not "always available" — the worker
                          caches on first visit while online, so a pinned article the crew has never
                          opened is not on disk yet. Claiming otherwise would be the "provably cached,
                          functionally useless" failure this file's header note is about, one level up.
                          The office-side copy in the author form carries the same caveat. */}
                      {article.isOfflinePinned ? (
                        <span className="mt-1.5 inline-flex items-center gap-1.5 self-start rounded-sm border border-accent/40 bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-ink">
                          <WifiOff aria-hidden="true" className="size-3.5" />
                          Saved on this device
                        </span>
                      ) : null}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </main>
  )
}
