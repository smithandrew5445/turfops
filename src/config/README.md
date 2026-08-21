# src/config — static configuration, no logic

Values that change per-deployment or per-rename, isolated so changing one is a one-line
edit.

- `brand.ts` — the product name (ADR-0004). "TurfOps" is a placeholder and will change.

## Belongs here

Constants, `as const` objects, and typed environment parsing. No functions with business
meaning, no I/O.

## Must NOT import

Everything. This is a leaf — `src/config/` imports nothing from `src/`. Any layer may import
it, including `domain/`.

## Rules

- **The product name appears nowhere else.** Every screen, email template, PDF header, and
  page title imports `brand`. Test assertions reference `brand.name`, never the literal
  string — otherwise renaming breaks the suite.
- No table, column, or type name derives from the brand. The repo directory name never
  appears in code.
- Secrets are never config values. They come from the environment at runtime, server-side
  only. `NEXT_PUBLIC_*` is public — treat it as printed on a billboard.
