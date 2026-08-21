# src/lib — small, dependency-free shared primitives

The narrow set of helpers every layer may use. This is the one directory `domain/` is
allowed to import, so it must stay framework-free and side-effect-free.

- `result.ts` — `Result<T>` and `AppError` (ADR-0003). The write path's return type.
- `money.ts` — integer microdollars (`bigint`), and the only sanctioned conversion helpers.

## Belongs here

Pure, generic utilities with no business meaning and no I/O. If a helper knows what a visit
is, it belongs in `src/domain/visits/`, not here.

## Must NOT import

`src/app/**`, `src/components/**`, `src/domain/**`, `src/db/**`, `src/actions/**`,
`src/adapters/**`, `next`, `react`. Anything that would make `domain/` transitively depend
on the framework.

## Rules

- YAGNI. This directory is where junk drawers form. A helper arrives when a second concrete
  caller exists, not before.
- No `utils.ts`. Name the file for what it does.
- Money never touches a float. Timestamps are `timestamptz` stored UTC, rendered local
  through one helper — never construct a date from parts without an explicit timezone.
