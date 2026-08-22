# TURF-008: Visit creation and scheduling

Slice: 1 — Property record + visit tracking
Status: **done** — `createVisit` has a caller at `/properties/[id]/visits/new`, and cancel and reschedule are inline on the property record's activity thread. Cancelling requires a reason from the enum, which doubles as the accident guard and produces a report ("how many did we cancel for scheduling errors") rather than only friction.
Size: M

## Why
One-off jobs (a fallen branch, a customer-requested extra mowing) need a way to get into the system. This completes the create-view-update cycle for visits.

## Acceptance criteria
- [ ] "Add job" button on property screen routes to visit creation form
- [ ] Form: select division, scheduled date, assigned crew, equipment, estimated hours, revenue (optional)
- [ ] Division dropdown populated from `divisions` table
- [ ] Creates visit with status=`scheduled`
- [ ] Validation: scheduled_date required, division required, assigned_crew required
- [ ] On success, redirects to property detail showing new visit in activity feed
- [ ] Server Action authorization check (office role only)
- [ ] Zod validation at boundary per `docs/standards.md`

## Notes
This is manual scheduling for one-offs. Recurring agreements (which generate visits automatically) are not in Slice 1. The nullable `agreement_id` FK makes recurrence additive later.
