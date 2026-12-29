# TURF-015: Durable notification delivery log

Slice: Later — needed before customer-facing notifications ship
Status: review (built in TURF-090 as `message_deliveries`)
Size: M

## Why
`SentRegistry` in `src/adapters/notifier/channel-notifier.ts` is in-memory. It stops a
double-submit and a retry inside one process. It does not stop a duplicate across two server
instances, or survive a restart.

That is honest and sufficient for crew push today — few devices, we control them, and a
duplicate "route updated" push costs nothing. It stops being sufficient the moment a
**customer** receives a notification, because the first customer-facing sends are invoices, and
a homeowner who gets the same invoice email twice calls to ask which one to pay.

This ticket exists so the `TODO` in `channel-notifier.ts` names a real ticket, per
`docs/standards.md` § Comments.

## The failure this prevents
The phase-2 VPS runs two app processes behind a reverse proxy. The monthly invoice run fires;
process A sends 60 invoice emails and records them in its own memory. Process B, handling a
retry after a timeout, has an empty registry — it has never seen those keys — and sends 43 of
them again. Forty-three customers receive duplicate invoices for the same work. There is no
record of what was sent, so reconstructing who got what means reading a mailbox.

## Acceptance criteria
- [ ] A `notification_deliveries` table keyed on the idempotency key the notifier already
      computes, with `UNIQUE(idempotency_key)` doing the enforcement in Postgres rather than
      in process memory
- [ ] Row records channel, recipient, template, `provider_message_id`, and outcome
- [ ] `SentRegistry` gains a Postgres-backed implementation; the in-memory one stays for tests
- [ ] A send that races another instance results in exactly ONE delivery, verified with two
      concurrent callers rather than asserted
- [ ] A provider failure is recorded, not just thrown — ADR-0003 § 4 (integration failures
      record and retry)
- [ ] Email-first holds: a push failure never suppresses the email (CLAUDE.md)
- [ ] Delivery history is queryable per customer, so "did she get the invoice?" is answerable
      without opening a mailbox

## Notes
Blocks nothing in Slice 1. Must land before the first customer-facing send, which per
`docs/roadmap.md` is invoicing — not before crew push.
