# TURF-035: An expired business licence or insurance policy stops all work, and nothing tracks either

Slice: capture can ship early; the alerting lands with or just after Slice 5 (notification delivery).
Status: todo
Size: M

## Why

The owner asked for a record of "license and training we regularly need." An earlier ruling
treated that as a per-person concern. It is **two concerns**, and the one that was missed is the
one that can end the business.

In most states, treatment work requires **two things at once**: a certified individual applicator
*and* a licensed pesticide **business** — variously a commercial applicator business licence, a
pest control business licence, or a state department-of-agriculture registration. Different
issuers, different renewal cycles, different consequences. An owner who diligently renews his own
applicator card and lets the business registration lapse **cannot legally spray**, and does not
find out until an inspector or a customer complaint surfaces it.

The asymmetry is the whole argument:

- An expired **individual** card means one person cannot spray and someone else covers.
- An expired **general liability policy or business licence means nobody works at all.**

Commercial clients, HOAs and municipalities will not let a crew past the gate without a current
certificate of insurance, frequently naming them as additional insured. An incident during a
coverage gap is an uninsured loss that can end the business.

## The failure this prevents

The GL policy renews on its annual anniversary in early November — the same fortnight the owner is
mounting plows, chasing salt, and signing seasonal snow contracts. The renewal notice arrives by
post and is not opened. On 4 December a property manager at a commercial lot emails asking for a
current COI naming the management company as additional insured, needed before the crew returns.
There is no current certificate. The lot goes unplowed, or worse, is plowed uninsured.

Nothing in the system knew the date existed.

## What actually expires and genuinely stops work

- State pesticide or fertilizer **business** licence / registration
- **General liability** policy — highest stakes of anything on this list
- Commercial auto policy
- Workers' compensation policy
- Snow-removal or contractor registration, and local business licence
- DOT number, and the biennial MCS-150 update where applicable
- Vehicle registrations and annual inspections where required

**Renewal cycles vary by state. Do not hardcode a cycle, a term length, or a threshold.** A
record carries the expiry date it was given; the system does not compute when a licence "should"
renew.

## The alert is the feature

A date column nobody looks at is paper with extra steps.

**60 and 30 days, and the 60 is the primary alert, not a courtesy.** Renewals in this trade
involve continuing-education credits or a medical exam appointment, neither of which happens in a
week. And the dates cluster in the two worst weeks of the year: insurance policies, municipal
registrations and state licences overwhelmingly renew on annual anniversaries falling in late fall
(snow prep) or early spring (cleanup rush) — the two moments the owner has least attention. That
clustering is also the argument for a **90-day horizon screen** showing everything expiring on one
line, rather than dates buried in individual records.

Email-first per CLAUDE.md, and addressed to the **owner**, never the crew member. This makes the
alerting dependent on Slice 5's `Notifier` delivery work being real (TURF-015).

## Shape

- A **flat table. No hierarchy.** These records do not nest and do not need a type taxonomy
  beyond a label.
- **Office-only, full stop** — with one arguable exception worth designing around: a COI
  *document* that a foreman may need to hand to a commercial site manager at a gate is a real
  trade moment. Note it; do not build a crew screen for it in this pass.
- **Zero PII.** These are policy numbers and dates belonging to a company, not to a person. That
  makes this the safest and most demo-legible item in the batch.
- Fields: carrier or issuer, policy or licence number, coverage limits, expiry date, and — the
  operationally important one — **who needs a copy**. The daily reality of a GL policy is not the
  expiry; it is a property manager emailing for a certificate naming them as additional insured,
  needed within the hour.
- The document itself goes through the **existing S3-compatible file-store adapter**. Soft
  dependency on **TURF-022** (photo upload pipeline), which is unbuilt — there is no upload path
  in the app today.
- **Shares one expiry-alert mechanism** with the person credentials from the forthcoming
  crew-member record. Build the alerting once, over both sources.

## Acceptance criteria

- [ ] A business credential record: label, issuer or carrier, policy/licence number, coverage
      limits (nullable — a licence has none), expiry date (`date`), and a "who needs a copy"
      field
- [ ] No renewal cycle, term length, or state-specific rule is hardcoded anywhere; expiry is
      entered, never derived
- [ ] The table carries **no** personal data, and a schema comment says so
- [ ] Office-only, gated like `/properties` and `/equipment`. Crew cannot enter
- [ ] A screen lists everything expiring within 90 days, one row per credential, soonest first
- [ ] An alert fires at 60 days and again at 30 days, to the **owner** by email, with the 60-day
      alert being the primary one and not visually secondary
- [ ] The alert path is the **same** mechanism the forthcoming person-credential record uses —
      one implementation, two sources
- [ ] A credential document can be attached through the existing file-store adapter, and is
      retrievable by an office user
- [ ] Tests: a credential 61 days out fires nothing, at 60 fires once, at 59 does not re-fire, at
      30 fires once more; an already-expired credential is visibly distinct from one expiring
      soon, and is never silently dropped from the horizon screen

## Sequencing

`green-thumb` ranked this **below the three open Slice 1 liability gaps**, and that order should
hold:

- **TURF-022** — no photo upload path exists at all, and for snow those photos *are* the
  slip-and-fall defence
- **TURF-027** — no service worker, so a crew force-closing in a dead zone has no software
- **TURF-028** — `no_salt` and other high-stakes flags are displayed but never acknowledged

But **capture can ship early and cheaply.** It is a small table and it is valuable the moment a
date is entered, because the owner can at least look. The alerting lands with or just after Slice
5. That split is the same "build the data to run the analysis, ship the analysis later" pattern
CLAUDE.md already commits to.

## Notes

The person half of the original request — employee and crew-member profiles, individual applicator
certifications, training records — is **a separate forthcoming ticket**, currently with `sentinel`
for the PII half. Do not model people here. The only shared surface is the alert mechanism, and
this ticket owns building it first because it has no PII to resolve.

Related: **ADR-0015** (why a subcontractor's COI belongs to a crew member, not a vendor),
**TURF-015** (durable notification delivery log — the alert's transport), **TURF-022** (upload
path).
