# ADR-0004: The product name is configuration, not content

Date: 2026-08-20
Status: Accepted

## Context

"TurfOps" is a working placeholder chosen to fill a nav bar in the wireframes. The real
name is undecided and will change. A name that leaks into 200 files becomes expensive to
change exactly when it matters most — at launch.

## Decision

The product name lives in **exactly one place**: `src/config/brand.ts`.

```ts
export const brand = {
  name: 'TurfOps',           // placeholder — will change
  legalName: 'TurfOps',
  supportEmail: 'support@example.com',
} as const
```

Every screen, email template, PDF header, and page title imports from it. Nothing else
hardcodes the name.

Supporting rules:

- `package.json` name stays generic: `field-service-app`.
- No table, column, or type name derives from the brand.
- The repo directory name never appears in code.
- Test assertions reference `brand.name`, never the literal string — otherwise renaming
  breaks the test suite.

## Consequences

- Renaming is a one-line edit plus a domain purchase.
- Slight indirection: reading a component shows `brand.name` rather than the literal.
  Accepted — the name appears mostly in layout chrome, so the cost is small.
- Favicon, logo assets, and the domain itself still need manual replacement. Only the
  *code* is rename-safe, and that is the expensive part.
