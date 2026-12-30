# TURF-091: chase unpaid invoices automatically

Slice: 7 — Sales
Status: done
Size: M

## Why

Chasing payment is a large part of the stakeholder's week, and the income depends on it.

## Acceptance criteria

- [x] An invoice needs a customer, a number and an amount; the due date comes from the customer's terms
- [x] The list opens on what is late, with the total owed and the total late
- [x] A reminder before the due date, two after, and a thank-you, all with wording the owner controls
- [x] Marking it paid or stopping reminders cancels anything still waiting to go
- [x] Turning messages on does not email people about old debts: only reminders due in the last 3 days go
- [x] An invoice for a customer with no email says so
- [x] Crew accounts cannot read or change invoices
- [x] Owner has reviewed it, and it is live

## Notes

- Records invoices sent some other way. It does not create, send or collect them, and typing each one in
  is the remaining chore: importing from whatever he bills with today is the next step to ask about.
- Someone who paid but has not been marked paid will still be reminded. The default wording allows for it
  before the due date.
