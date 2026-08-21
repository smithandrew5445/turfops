# TURF-018: The crew screen's "Property" link is a guaranteed dead end

Slice: 1 — Property record + visit tracking
Status: todo
Size: M

## Why
`src/app/(field)/today/page.tsx` renders a **Property** button on the crew screen linking to
`/properties/${propertyId}`. That route is guarded by `property:read:list`, which the crew role
does not hold. `routeAccessFor` also default-denies the prefix.

So this is **not a leak** — the guard works, twice. It is a usability defect with a security
smell: a crew member standing at a property, mid-route, taps the obvious button and gets bounced.
Found by `sentinel` while auditing the redaction findings.

The permission model already anticipated the right answer. `property:read:for_assigned_visit`
exists in `src/lib/auth/roles.ts` and is **granted to crew**, but is consumed nowhere in the
codebase — it appears only in the role definition and its tests. The design intent was a
crew-scoped property view; it was never built, and the office link got wired in its place.

## The failure this prevents
Maria is at 412 Ridgeway. The gate code is on the property record. She taps **Property** — the
only button that looks like it leads to property details — and is redirected away from her own
route screen. She has no way to reach the gate code from the field, so she calls the office,
which is exactly the paper-and-phone loop this app exists to remove.

Worse, it teaches crews that buttons on this screen are unreliable, which is corrosive on a
screen where the other buttons record liability timestamps.

## Two acceptable resolutions — pick one deliberately
**(A) Build the crew-scoped view.** A read-only property page gated on
`property:read:for_assigned_visit`, showing ONLY what a crew needs at a property: address, gate
and access details, animal warning, no-salt rule, parking, obstacles, slope, and recent crew
notes. **No customer account data, no money, no visit revenue, no invoice history.** Scoped so a
crew can open it only for a property they have an assigned visit on TODAY — the same shape as
`VisitScope`, not "any property".

**(B) Remove the link** and surface the needed details inline on the field screen, which already
renders standing crew notes for the current visit.

(A) is the better answer if a crew genuinely needs more than the current visit's notes; (B) is
correct if they do not. `field-scout` should decide which, since it owns field conditions.

## Acceptance criteria
- [ ] No control on a crew screen navigates to a route the crew role cannot enter
- [ ] If (A): the page is scoped to assigned visits, not to any property id, and a crew cannot
      read a property they are not assigned to by editing the URL — asserted by a test, not by
      the guard's presence
- [ ] If (A): `property:read:for_assigned_visit` is actually consumed, so the permission stops
      being decorative
- [ ] If (A): the crew view carries no money-capable field, consistent with `FieldDay`
- [ ] An e2e assertion that the crew's own route screen is reachable and its controls resolve

## Notes
Related: `redline` findings 14/15 fixed the money-redaction wiring on this screen. This ticket is
the navigation half of the same audit and is not a security defect — the guards hold.
