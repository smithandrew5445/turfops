# ADR-0015: Supplier is a text field, not a vendor entity — and a subcontractor is not a supplier

Date: 2026-08-21
Status: Accepted

## Context

The owner raised three future record types on 2026-08-21: vendors we buy from, materials we
reorder, and licences and training we have to keep current. `green-thumb` ruled on all three.
Materials became an amendment to **TURF-016**; credentials became **TURF-035**. Vendors were
declined, and this ADR exists so the decline is findable — a vendors table is the kind of
proposal that looks obviously correct and will be re-raised by the next reader or agent unless
the reasoning is written down somewhere they will trip over it.

TURF-016's purchase record already carries `supplier` as one of six fields. The question was
whether to promote it to its own table with contacts, account numbers and terms.

At ~150 properties the real vendor list is **6–9 names, stable for years**: one salt supplier,
one or two nurseries, a hardware store, a parts and service dealer, a fuel card, a dump or
transfer station, a bulk yard. That is a list the owner keeps in their phone. It is not a
dataset.

Three candidate justifications were examined, and each fails on its own terms.

**"Was the salt guy cheaper last year?"** This is a genuinely real question — TURF-016 already
names a November $6.50/bag against a January $11/bag shortage price as history worth keeping.
But a vendor row buys nothing for it. Unit cost by supplier over time is a `GROUP BY supplier`
over the purchase ledger; the row adds a join and **zero facts**. What the query actually needs
is *consistent spelling*, and the fix for that is a suggest-past-values input, not an entity.
The answer is also rarely actionable: in a shortage every supplier's price moves together, and
this operator will not switch over $0.40/bag when the relationship, 5am availability, and being
loaded without an appointment are worth more than the delta.

**An account number or contact hunted at 5am.** The strongest case, and still insufficient. The
owner's phone already holds it, the yard's opening hours are the real constraint, and building
vendor CRUD to store a phone number is contacts-app scope, not field-service software.

**Subcontractor certificate-of-insurance expiry.** Here `green-thumb` corrected the premise
rather than weighing it, and this is the part most worth recording: **a plow subcontractor is
not a vendor.** The distinguishing test is *does this party's work land on a visit?* A sub
clears a lot at 3am, so their hours belong in job costing and their name belongs in the
liability record of who cleared that walk. A salt supplier sells a pallet and never touches a
property. Filing a sub under vendors would sever them from visit attribution, which is the one
thing that would genuinely break.

## Decision

1. **`supplier` stays a text column on the TURF-016 materials purchase record.** No `vendors`
   table, no vendor CRUD, no vendor detail screen.
2. **The purchase form suggests previously used supplier values.** This is the whole of the
   data-quality fix: it stops "Morton" / "morton" / "Morton Salt Co" fragmenting the price
   history that TURF-016's variance report depends on. It is an input affordance, not an entity.
3. **Vendor price comparison is a query, not a schema.** Unit cost by supplier over time groups
   the purchase ledger. Nothing needs to be added to support it.
4. **A subcontractor is a crew member, not a supplier.** Its home is the forthcoming
   crew-member record with `type = 'subcontractor'` and no employment stint — so subcontractor
   hours reach job costing and subcontractor names reach the liability record of who cleared a
   given property. A sub's own COI, if it is ever tracked, is a credential record (TURF-035)
   hanging off that person, not a field on a vendor.
5. **The test for reopening this.** A vendors table becomes worth proposing when something we
   need to know about a supplier is *not derivable from the purchases we made from them* — for
   example, negotiated per-unit terms that must be enforced at entry time, or a supplier
   relationship that has to be authorized or scoped. Volume alone is not the trigger; a longer
   list of names is still a list of names.

## Consequences

- The materials purchase record keeps six fields and stays enterable on a phone at 6am, which
  is TURF-016's survival condition. See that ticket's catalogue section: entry speed is the
  difference between a ledger that gets filled in and a variance report showing a **fake**
  variance.
- Supplier spelling drift is a real residual risk, mitigated by the suggest input and by
  nothing else. If the price-history query ever reads wrong, check for fragmented spellings
  before concluding the ledger is incomplete.
- We cannot store a supplier's phone number, account number or hours. That is deliberate and it
  is not a gap — it is the owner's phone's job.
- Subcontractors reaching the system through the crew-member record means snow subcontractor
  hours land in the same job-costing path as employee hours, which is the correct outcome and
  was not available if they had been modelled as vendors.

## Rejected

**A vendors table with a FK from purchases.** Adds a join and no facts. Every question it was
proposed to answer is already answerable from the purchase ledger, and the one thing it would
genuinely improve — spelling consistency — is an input concern.

**A lightweight vendor list used only as a picker.** This is the suggest-past-values input with
extra tables. A picker sourced from distinct past values is strictly better here, because it is
grown from what actually happened and cannot drift out of sync with the ledger. Same principle
as the material catalogue in TURF-016: grown from use, never seeded.

**Track subcontractor COIs on a vendor row.** Wrong home, per the visit test above. It also
splits "who was on this property at 3am" across two unrelated tables, which is exactly the
liability record we cannot afford to fragment.
