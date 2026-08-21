# TURF-024: `/` is the framework's scaffold placeholder

Slice: 1 — the first screen anyone sees
Status: review
Size: S

## Why
`src/app/page.tsx` rendered the brand name and the sentence "Field-service management. Scaffold
only — no features yet." It was unauthenticated, indexable, and the first thing a hiring manager
loads.

Everything behind it is real: 747 unit tests in 20 files, a working sign-in on Better Auth, a
durable offline write queue that survives a reload, thirteen ADRs. The front door said none of it.
Flagged independently by `palette` and `redline`.

## The failure this prevents
A reader arrives, sees a page that describes itself as a scaffold with no features, and leaves
before finding the sign-in form. The app's own home page is the strongest argument against reading
any further.

## Acceptance criteria
- [x] `/` is a real single-screen landing page, moved to `src/app/(public)/page.tsx` so it
      inherits that group's shell — the field scheme, the skip link, and a viewport that does not
      disable pinch-zoom. `src/app/page.tsx` is deleted; two files exporting `/` is a build error.
- [x] Leads with the problem, not a feature list: the same job's information in three places
      that do not talk.
- [x] Demo credentials for both roles **printed on the page**, with what each role can see. A
      reader will not open the README first.
- [x] Names `docs/case-study.md` and `docs/decisions/` as what to read next.
- [x] Honest status: Slice 1 sound and demoable, named things deliberately unbuilt, and the
      permanent non-goals (no multi-tenancy, no billing, no white-labeling, not for sale).
- [x] `brand.name` from config, never a literal (ADR-0004).
- [x] Existing tokens and components only — `Panel`, `LinkButton`, the type scale. No new visual
      language, nothing existing restyled.
- [x] Real heading hierarchy (one `h1`, `h2` per section), ≥48px on every tappable target,
      single column at every width.
- [x] A real `<title>` and description, and `robots: { index: true }` overriding the `(public)`
      layout's `noindex` — this is the one page in that group meant to be found.
- [x] `npm run typecheck`, `npm run lint`, `npm test` (747/20) pass; `npm run build` succeeds
      with `DATABASE_URL`, `AUTH_SECRET` and `AUTH_URL` all unset, and `/` prerenders static.

## Left open, deliberately

**`/` is not in `PUBLIC_PREFIXES`.** `src/lib/auth/route-policy.ts` treats any path outside that
list as in-app, so `src/proxy.ts` redirects a visitor with no session cookie to `/sign-in?next=/`
— which means the landing page is currently unreachable by exactly the audience it was written
for. The page itself is correct and prerenders; the routing is not.

Not fixed in this change because `route-policy.ts` was another agent's file this pass. The fix is
one array element plus a case in `route-policy.test.ts`, whose `privatePaths` fixture currently
asserts `/` is private and must be updated with it.

**Links are paths, not anchors.** `docs/case-study.md` and `docs/decisions/` are printed as
repository paths rather than hyperlinks, because the repository is not published yet and a 404 on
the one screen whose job is being trustworthy costs more than a path a reader can find in a clone.
They become anchors when the repo goes public.

**Credential strings are duplicated** between `src/db/seed/accounts.ts` and
`src/components/public/demo-credentials.tsx`, with no test enforcing the pairing. Importing the
seed module into a public route would pull the Drizzle schema in to read four literals. Recorded
in README § Demo data.
