# TURF-011: Auth roles (office and crew)

Slice: 1 — Property record + visit tracking
Status: partial — roles, permissions, guards and route policy done and tested; Better Auth NOT wired, blocked on ADR-0012, and no sign-in page (TURF-021)
Size: M

## Why
Crew role cannot see pricing, financials, or the full customer list. A third role (customer-facing portal) is future direction; starting with a real role model now means adding a third role later is easy. Retrofitting a boolean is not.

## Acceptance criteria
- [ ] Better Auth configured with `role` enum: `office`, `crew` (customer deferred to portal phase)
- [ ] Office role: full access to all screens, all data including pricing/revenue
- [ ] Crew role: field screen only, no pricing visible, cannot read customer list or financials
- [ ] Every Server Action checks role as first statement (ADR-0002: Server Actions are public endpoints)
- [ ] Unauthorized access returns typed AppError, shows error screen (not silent failure)
- [ ] Middleware redirects crew role away from office-only routes
- [ ] Role assigned at user creation (seed script for dev/demo)
- [ ] Session includes role; no per-request DB lookup required

## Notes
CLAUDE.md § Known future direction: customer-facing portal requires a role model, not `is_admin`. This ticket sets up office + crew; customer role is additive later. Crew profitability data is captured but never displayed to crew per roadmap.md § Slice 6 cautions.
