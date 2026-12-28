# TURF-087: the nightly reset keeps some of what visitors change

Slice: 0 — Portfolio demo
Status: done
Size: S

## Why

On 2026-12-28 the live board had Crew A's stops in an order the seed does not produce. The reset wrote
back only the columns the seed mentions, and the seed never mentions `visits.display_sequence`, so a
visitor's reordered route stays reordered every night. The same gap covered a visit's materials cost, an
equipment serial number, an article's video, a hidden info category and a crew's roster confirmation.

## Acceptance criteria

- [x] The reset puts back every column of a seeded row except its id, its creation time and
      `photos.byte_size` (TURF-044)
- [x] A crew's roster confirmation is cleared along with the people it was about
- [x] An integration test edits seeded rows, runs the reset and compares whole rows
- [x] The seed itself is unchanged: it still leaves columns it does not manage alone
