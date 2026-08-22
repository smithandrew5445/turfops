# TURF-011: Auth roles (office and crew)

Slice: 1 — Property record + visit tracking
Status: done — 2026-08-22. Better Auth wired (ADR-0012); sign-in page shipped (TURF-021)
Size: M

## Why
Crew role cannot see pricing, financials, or the full customer list. A third role (customer-facing portal) is future direction; starting with a real role model now means adding a third role later is easy. Retrofitting a boolean is not.

## Acceptance criteria
- [x] Better Auth configured with `role` enum: `office`, `crew` (customer deferred to portal phase)
- [x] Office role: full access to all screens, all data including pricing/revenue
- [x] Crew role: field screen only, no pricing visible, cannot read customer list or financials
- [x] Every Server Action checks role as first statement (ADR-0002: Server Actions are public endpoints)
- [x] Unauthorized access returns typed AppError, shows error screen (not silent failure)
- [x] Middleware redirects crew role away from office-only routes
- [x] Role assigned at user creation (seed script for dev/demo)
- [x] Session includes role; no per-request DB lookup required

## Notes
CLAUDE.md § Known future direction: customer-facing portal requires a role model, not `is_admin`. This ticket sets up office + crew; customer role is additive later. Crew profitability data is captured but never displayed to crew per roadmap.md § Slice 6 cautions.

## Resolution — 2026-08-22

The status line above sat at "partial, Better Auth NOT wired" long after it stopped being true, and
was corrected during the deployability review. Verified against the code rather than the ticket:

- **Role enum** — `src/lib/auth/roles.ts`. `ROLES` carries `customer` already, `ENABLED_ROLES` is
  `office` + `crew`. The third role is modelled and disabled, not absent, which is the point of
  CLAUDE.md's "not an `is_admin` boolean".
- **Session carries the role with no per-request lookup** — `role` and `assignedCrew` are
  denormalised onto `sessions` in `src/auth/better-auth.ts`, declared `input: false` so a caller
  cannot post `role: 'office'` and have the library accept it. A `databaseHooks` hook resolves the
  role from `users` at session creation; `sessions.role` is NOT NULL with no default, so a bug here
  fails the sign-in loudly rather than minting a roleless session (ADR-0012 § Rejected).
- **Role redirects live in the layouts**, not the proxy — `src/proxy.ts` cannot read a real role
  without a database call, so it only redirects the signed-out to `/sign-in?next=`, validating the
  target to avoid an open redirect. `requireRole()` in `(office)/layout.tsx` and `(field)/layout.tsx`
  does the role check where the role is actually knowable.
- **Seed assigns roles** — `src/db/seed/accounts.ts`, one `office` and one `crew`.
- Crew money redaction is by explicit allow-list (ADR-0013), and Playwright signs in through the
  real form once per role.
