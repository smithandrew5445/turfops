# Agent Team & Stack Design

**Date:** 2026-08-20

## Project

Field-service management software for a small lawncare / landscaping / snow-removal
operation. Portfolio piece first, then working software for the owner's own business.
Not for sale.

## Stack decision

Next.js 15 (App Router) · TypeScript strict · Tailwind + shadcn/ui · Postgres ·
Drizzle ORM · Better Auth · Vitest + Playwright · S3-compatible storage (Cloudflare R2).

**Rationale.** This combination is the most-requested one in current full-stack job
postings, so it maximizes portfolio signal. One language front to back means the API and
UI share a type system. Free tiers give a live demo URL, which beats a screenshot on a
résumé. It survives the transition to real business software.

**Trade-off accepted.** A single Next.js app hides backend depth — there's no separate API
service to point at in an interview. Mitigated by keeping the API layer explicit and
documented (`conduit` owns this) and by writing ADRs that demonstrate judgment.

**Rejected:** separate React SPA + Express (more hosting complexity for marginal signal);
Python backend (would split the type system; only justified if targeting Python roles).

## Cost architecture

The controlling fact: **Vercel Hobby prohibits commercial use and free Postgres tiers pause
on inactivity.** Phase 2 must therefore move hosts. Making that move cheap is an
architecture problem, not a hosting problem.

The portability budget (six rules) and the cost rules (geocode-once caching, OSM tiles,
scheduled weather polling, image compression, SMS opt-in) are recorded in `CLAUDE.md` and
enforced by `blueprint`. The highest-leverage single decision is caching property
coordinates at creation — properties don't move, and this removes most map-API spend.

Projected cost: **$0/mo in phase 1; ~$5–15/mo in phase 2** (VPS + Postgres + R2 + domain).

## Team: 11 agents

**Coordination:** `foreman` (orchestrator), `scope-warden` (YAGNI enforcer).
**Domain:** `green-thumb` (business reality), `field-scout` (field conditions).
**Technical:** `blueprint` (architect), `bedrock` (data), `conduit` (API), `palette` (UI),
`sentinel` (security/reliability).
**Quality & knowledge:** `redline` (QA/devil's advocate), `scribe` (docs).

### Additions beyond the originally requested seven, and why

- **`scope-warden`** — scope, not code quality, is what kills solo projects.
- **`bedrock`** — this domain is schema-heavy (recurring agreements, seasonal contracts,
  route sequences, weather-triggered snow visits). Schema mistakes are the most expensive
  mistakes available here.
- **`sentinel`** — phase 2 stores customer home addresses, gate codes, and access notes.
  That is genuinely sensitive data. Also owns the tested-backup requirement.
- **`field-scout`** — kept separate from `green-thumb` at the user's direction. The SME
  knows the *business*; `field-scout` knows the *conditions*.

### Deliberately omitted

A DevOps agent (deployment is thin; `blueprint` absorbs it) and a marketing/copy agent
(not for sale; `scribe` covers the words).

### Design conventions

Each agent file states what it owns, what it explicitly does *not* own, who it hands off
to, and its non-negotiables. Advisory agents (`scope-warden`, `green-thumb`,
`field-scout`, `redline`) have **no write tools** — `redline` in particular must not be
able to quietly patch what it is judging. Model tiering: Opus for `foreman`, `blueprint`,
`sentinel`, `redline`; Sonnet for the rest.

## Status

Agent files, `CLAUDE.md`, and this spec are written. No application code exists yet.
Next step: brainstorm and scope the first feature slice.
