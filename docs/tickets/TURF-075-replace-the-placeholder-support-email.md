# TURF-075: Replace the placeholder support email

Slice: cross-cutting — the public front door
Status: todo
Size: S

## Why
The privacy policy and terms name `support@example.com` as the contact for questions and data
requests. A legal page whose contact address goes nowhere tells a reader that nobody is actually
answering, and a hiring manager who clicks it finds that out.

## Acceptance criteria
- [ ] Owner chooses the address. It must be a personal or project address, never an employer one
      (handoff § STANDING CONSTRAINTS 1), and it will be public and scraped
- [ ] `brand.supportEmail` in `src/config/brand.ts` is the only place it changes (ADR-0004)
- [ ] `brand.test.ts` rejects `example.com`, so the placeholder cannot ship again unnoticed
- [ ] `/privacy` and `/terms` render the new address as a working `mailto:` link

## Notes
Split out of TURF-074 on 2026-10-02. The owner chose to leave the placeholder in place until the
address is decided. Consider a forwarding alias on the project domain instead of a personal inbox,
so the address survives the working name changing.
