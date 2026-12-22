# TURF-075: Replace the placeholder support email

Slice: cross-cutting — the public front door
Status: done — 2026-12-22
Size: S

## Why
The privacy policy and terms name `support@example.com` as the contact for questions and data
requests. A legal page whose contact address goes nowhere tells a reader that nobody is actually
answering, and a hiring manager who clicks it finds that out.

## Acceptance criteria
- [x] Owner chooses the address: `support@andrewsmithdev.com`, an alias on the owner's own domain
      forwarded by ImprovMX, so the destination inbox can change without a code change
- [x] `brand.supportEmail` in `src/config/brand.ts` is the only place it changes (ADR-0004)
- [x] `brand.test.ts` rejects reserved example domains and personal-inbox domains
- [x] `/privacy` and `/terms` render the new address as a `mailto:` link (unchanged markup)
- [x] Mail to the address arrives: ImprovMX domain added, MX (mx1/mx2.improvmx.com) and SPF records
      on andrewsmithdev.com via Vercel DNS, and the owner received a test message on 2026-12-22

## Notes
Split out of TURF-074 on 2026-10-02. The owner chose to leave the placeholder in place until the
address is decided. Consider a forwarding alias on the project domain instead of a personal inbox,
so the address survives the working name changing.
