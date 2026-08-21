# ADR-0002: Server Actions as the default write path

Date: 2026-08-20
Status: Accepted

## Context

Writes can go through Server Actions (a server function called like a local function) or
route handlers (a real URL plus a client-side `fetch`).

The deciding factor is field conditions. A Server Action attached to a `<form>` submits
through the browser's native form handling, so a crew member tapping "Complete" while the
page's JavaScript is still loading on a bad rural connection **still submits**. With
`fetch`, that tap does nothing.

A native iOS/Android app cannot call Server Actions. But the likely customer-facing
client is a PWA, which runs in a browser and can use Actions normally.

## Decision

**Server Actions for all in-app writes** — completing a visit, saving crew notes, drafting
an invoice, adding a quote line.

**Route handlers only where a real URL is required:**

1. QuickBooks webhooks — their servers POST to us, so they need an address.
2. Cron jobs — an authenticated URL any scheduler can hit (also required by the
   portability budget: no dependence on a platform-specific scheduler).
3. Photo uploads — file streaming is better served by a route handler.
4. Public calculators, if embedded as a widget on the marketing site.

## Consequences

- Roughly half the code per write: no hand-written endpoint plus `fetch` pair.
- Progressive enhancement is free — the field app degrades gracefully on slow connections.
- **A Server Action is a public endpoint.** Next.js exposes it as a callable URL, and
  anyone can invoke it with arbitrary arguments. "The UI only shows this button to the
  office role" protects nothing. Every Action must re-derive the session, authorize, and
  validate its input as its first statements. This is the most commonly missed security
  boundary in Next.js apps precisely because the syntax makes the call feel local.
- A future **native** app would need real endpoints added. This is additive work, not a
  rewrite — the decision is reversible and not one of the expensive ones.
