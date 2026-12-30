# TURF-090: follow up with leads automatically

Slice: 7 — Sales
Status: partial (live; waits for a private copy to test against the real service)
Size: L

## Why

The stakeholder runs the business alone with 8 full-time employees and is not technical. Leads arrive by
phone and Facebook. Every reply, reminder and date he has to remember is time he does not have.

## Acceptance criteria

- [x] A public form at `/quote` adds a lead due today; `?from=facebook` records where it came from
- [x] The form is limited per visitor and per day, and has a trap field for scripts
- [x] An instant reply, two quote reminders, and one morning email to the owner
- [x] The owner can change the wording, the timing, and whether each message goes; a misspelled blank is
      caught on save; the original wording can be put back
- [x] Logging a call picks the next follow-up date when none is chosen
- [x] Quote reminders stop when anything is logged after the quote, and when the person opts out
- [x] Each message is sent once, even if two runs overlap; failures are retried three times and shown
- [x] The owner types a business email and is given the DNS records to pass on; nothing is sent until the
      domain is verified
- [x] Nothing is hardcoded to one business. Each business still runs its own copy (no multi-tenancy)
- [x] Without `RESEND_API_KEY` nothing is ever emailed. The public demo has none and must stay that way
- [ ] A real email has been sent through the real vendor from a real domain
- [x] Owner has reviewed it, and it is live

## Notes

- Migration 0019, needed in production BEFORE the code.
- Vendor: Resend, in one file (`src/adapters/notifier/email-resend.ts`). Free plan on 2026-12-29: 100
  emails a day, 3,000 a month, 3 domains.
- `/api/cron/daily` runs at 12:00 UTC from `vercel.json`. On a VPS, crontab and curl.
- We cannot see replies: they go to the owner's own inbox. He has to log one, or the second quote
  reminder still goes.
- Not built: calls and Facebook messages adding leads by themselves. Calls need a phone service that
  reports them. Facebook lead ads need Meta's app review.
