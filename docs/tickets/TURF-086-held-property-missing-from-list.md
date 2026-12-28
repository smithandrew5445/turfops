# TURF-086: a property on hold is missing from the default property list

Slice: 1 — Property record + visit tracking
Status: review
Size: S

## Why

86 Wrenfield Ct is on hold and on today's board, but the property list does not show it and its filter
reads "Suspended 0". The seeded property is archived as well as suspended, and the list's counts cover
only the properties in the current Service scope. An office user looking for held accounts is told there
are none.

## Acceptance criteria

- [x] An account on hold can be found from the property list's default view
- [x] The seed does not archive a property that has a stop today
