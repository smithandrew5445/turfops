# TURF-092: bring unpaid invoices in from QuickBooks Desktop

Slice: 7 — Sales
Status: partial (live; waits for a private copy to test against the real service)
Size: L

## Why

He bills from QuickBooks Desktop. Typing each invoice in again (TURF-091) is the chore that would stop him
using the reminders, and a payment he forgot to mark here means emailing someone who has paid.

## Acceptance criteria

- [x] Unpaid invoices come in with their customers, by themselves, showing what is still owed
- [x] A payment recorded in QuickBooks stops the reminders and sends the thank-you
- [x] Voided and deleted invoices go away, and nobody is thanked for them
- [x] We only ask QuickBooks questions. Nothing here can change his books
- [x] A check that stops half way, or opens a different company file, changes nothing
- [x] Customers and invoices already typed in here are linked, not added twice
- [x] Reminders wait when the last check is over 36 hours old, and the morning email says so after 3 days
- [x] Setup is five steps on one page. The password is ours, shown once and stored as a hash
- [x] The public demo refuses to connect
- [ ] Works with a real copy of QuickBooks Desktop and the real Web Connector
- [x] Owner has reviewed it, and it is live

## Notes

- Desktop has no web API. Intuit's free Web Connector runs on the PC and calls `/api/quickbooks`, so checks
  only happen while that PC, QuickBooks and the Web Connector are on. Windows only.
- **Not tested against real QuickBooks.** `integration/quickbooks.test.ts` plays both parts from Intuit's
  guide and qbXML reference. Expect to adjust something on the first real run, on the private copy: it needs
  a public HTTPS address (or localhost on the same PC).
- Every answer is stored until the check is complete, then applied in one transaction.
- An invoice missing from the unpaid list is looked up by id. Only a linked payment counts as paid.
- An invoice for a job goes to the customer above the job.
- A contact detail typed here is kept, except that an email changed in QuickBooks afterwards wins.
- The file id survives a disconnect, because QuickBooks refuses the same app under a new one.
- Amounts are read as US dollars, which is all he bills in (confirmed 2026-12-30). Several currencies are not handled.
- `saxes` was added to parse XML: strict, one small dependency, and document types are refused.
- Confirmed 2026-12-30: his PC runs Windows. Still to ask him: which year of QuickBooks Desktop (2015 or newer is
  needed), and whether QuickBooks already emails payment reminders, so customers do not get both.
