# TURF-026: a permanently rejected write can be seen but not cleared

Slice: 1 — Property record + visit tracking
Status: todo
Size: S

## Why

TURF-013 gives a crew an actionable state when a write is permanently rejected — the office canceled
the visit, the session expired, the visit had already moved on. The stop reads **"Didn't save"**, the
logged times are shown so they can be read down the radio, and there is a `tel:` link to call the
office. Deliberately **no retry button**: a retry that can never succeed trains the crew to tap it
forever.

The bar also offers **Clear**, behind a second confirm, because clearing destroys the only surviving
copy of what happened at that address. That confirm currently does nothing but close itself.

The reason is a real constraint, not an oversight. `src/offline/outbox.ts` keeps a blocked entry
**forever, on purpose**:

> `blocked` — terminal for the queue. Never retried, never deleted. The payload is kept forever
> because it is the only surviving record of what the crew observed at that address.

There is no discard operation to call, and adding one is `conduit`'s call — it changes what the outbox
guarantees. So the UI ships with the confirm visible and inert-by-design rather than pretending.

## Why the affordance was not simply removed

`palette`'s own standing rule is that an inert control which looks live is worse than a missing one
(field-scout FINDINGS 4 and 5 — that is why Pause is gone and Photo is disabled with a caption). This
is the borderline case: without any Clear, a permanently rejected entry sits in the crew's banner
count for the rest of the shift with no way to acknowledge it, which makes the banner's number
permanently wrong and trains them to ignore it. That is the failure ADR-0003 §3 is most concerned
with. The confirm is therefore kept and this ticket is filed, rather than shipping a screen where the
count can never reach zero.

**If this ticket is not taken soon, remove the Clear button instead.** An affordance waiting on a
ticket is acceptable for one iteration, not indefinitely.

## Acceptance criteria

- [ ] A blocked entry can be discarded from the device by an explicit, twice-confirmed crew action
- [ ] Discarding is **recorded somewhere durable first** — the payload is the only copy of what the
      crew observed, so it must not be deleted without a trace. An office-visible record of "the
      crew cleared a rejected write for this visit, here is what it said" is the point
- [ ] The banner's count reaches zero afterwards, so the number stays trustworthy
- [ ] The retryable-flavour blocked state (`retries_exhausted`) keeps its retry button — that one is
      still unsent and may well land, and it is a different thing to tell the crew

## Notes

Call site: the `rejected` branch of `src/components/field/visit-action-bar.tsx`, marked
`TODO(TURF-026)`.

Do not solve this by removing the blocked entry silently on the next flush. "Never retried, never
deleted" exists because a liability record must not disappear because a queue felt tidy.
