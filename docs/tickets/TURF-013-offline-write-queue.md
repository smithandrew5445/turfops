# TURF-013: Offline write queue for crew actions

Slice: 1 — Property record + visit tracking
Status: todo
Size: L

## Why
A crew member who taps "Complete" on a dead connection must not lose the record. Today the
optimistic state lives in React `useState`, so it evaporates on unmount, refresh, or a
force-close — and the crew has no way to know it happened.

`field-scout` rated this CRITICAL and it is the one thing blocking the field screen from being
fit for real use.

## The failure this prevents
Maria completes a visit at 412 Ridgeway at 10:30am, at the edge of cellular coverage. The
button shows "Saving…". She locks the phone and drives on. Two stops later she force-closes
the app to clear a frozen map. The completion is gone — it lived in component state, not
storage. The visit reads `in_progress` forever. The office calls at 3pm: "you never closed out
412 Ridgeway." She re-logs it from memory, guessing the arrival and departure times. Job
costing for that visit is now fiction, and job costing is the spine (CLAUDE.md).

## Acceptance criteria
- [ ] Crew mutations persist to durable local storage (IndexedDB) BEFORE any network attempt
- [ ] A queued write survives unmount, refresh, force-close, and device restart
- [ ] Each queued write carries the idempotency key the Server Action already expects, so a
      replay creates one record — `visit_status_events` has `UNIQUE(visit_id,
      idempotency_key)` and `foreman` verified it against live Postgres
- [ ] Writes flush in order on reconnect; a failure re-queues rather than dropping
- [ ] `OfflineBanner` reports the REAL queue depth, not a placeholder constant
- [ ] Sync state is never silently green while writes are pending
- [ ] A permanently rejected write (e.g. the visit was canceled office-side) surfaces to the
      crew as an actionable state, not a silent discard
- [ ] Tests: queue survives simulated reload; replay creates exactly one event; out-of-order
      flush is impossible; a rejected write is visible
- [ ] The `test.fixme` e2e assertions covering offline behaviour are re-enabled

## Notes
`src/components/field/*` already carry `TODO(TURF-007)` markers at every write point, and the
UI already tells the crew "taps queue locally" — that promise is currently unkept, which is
worse than not making it. ADR-0003 category 3 specifies the intended behaviour: queue, never
fail, and show honest sync status.
