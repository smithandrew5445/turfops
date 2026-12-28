# TURF-088: the property list helps you find a property

Slice: 1 — Property record + visit tracking (follows TURF-084)
Status: review
Size: M

## Why

The list had no search, three rows of filter chips, and two status filters that multiplied: "Serviced"
hid a held property while "Suspended" read 0 (TURF-086). It also did not say when a crew is next there,
which is why most people look an address up.

## Acceptance criteria

- [x] Search by street, customer, town or zip, across the whole book including former properties
- [x] One choice of three views with counts: Serviced, On hold, No longer serviced
- [x] Rows grouped by town and ordered by street name, not by house number
- [x] Each row says the next visit and its crew, or when we were last there
- [x] A held property is marked in words and colour in every view
- [x] Works without JavaScript and passes the WCAG AA scan
- [ ] Owner has reviewed it
