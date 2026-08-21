# TURF-021: There is no sign-in page, and no ticket said so

Slice: 1 — blocks the demo and 24 of 32 e2e tests
Status: review
Size: S

## Why
`src/app/(public)/` does not exist. There is no `/sign-in` route anywhere in the app.

TURF-011 covers roles, permissions and guards, and none of its acceptance criteria names a
sign-in route. So even after `bedrock` lands the ADR-0012 schema change and `conduit` wires
Better Auth, **there will still be nowhere to log in.** The work was falling between two tickets.

Found by `redline` on its third pass, and it is the single thing most in the way: 24 of 32
Playwright tests are `test.fixme`'d on "needs an authenticated session", the seeded demo accounts
(`src/db/seed/accounts.ts`) cannot be used, and a hiring manager opening the deployed app sees the
designed denied state and nothing else.

## The failure this prevents
Everything works and nobody can see it. The schema is sound, 652 tests pass, the seed puts 10
visits on today's route — and the app renders a signed-out panel because there is no form to
submit. The demo is a screenshot of a locked door.

## Acceptance criteria
- [x] `/sign-in` under `src/app/(public)/`, email + password, no OAuth (portability budget:
      self-hostable auth as a library, never per-user vendor pricing)
- [x] Uses the existing design tokens; matches the two shipped screens rather than inventing a
      third visual language
- [x] **Usable on a crew tablet**: large touch targets meeting the field touch floor, no small
      links, works with gloves and in sunlight (`field-scout` owns the review)
- [x] Failure messages do not reveal whether an email exists — no "no such user" versus "wrong
      password"
- [x] Never logs or returns a password, token, or session id, in any error path
- [x] Redirects to the role's home after sign-in via the existing `ROLE_HOME` (`/today` for both
      roles today), not a hardcoded path
- [x] The denied-state panels on `/today` and the property record link here
- [x] `IS_AUTH_WIRED` flips only once this route exists and works — DELETED rather than flipped,
      along with its branch in `src/proxy.ts`, since the reason for it is gone
- [x] The 24 `test.fixme`'d e2e tests are re-enabled and pass against seeded data — 31 pass, 1
      remains `fixme` on a blocker that is neither auth nor seed (activity-thread pagination; the
      snow visit with a materials line sits at position 26 of a 25-row window)

## Notes
Blocked by ADR-0012: `bedrock` must land the auth schema change before `conduit` can configure
Better Auth. This ticket is the step after that, and it is small — but it is the difference
between a verified codebase and a demoable product.
