# TURF-056: the 64KB envelope allowance is a fixed constant under a growing form

Slice: cross-cutting — envelope arithmetic
Status: **partial** — a REAL multipart envelope is now measured at both endpoints
(`api/photos/route.test.ts`, `api/info-images/route.test.ts`) and asserted against
`MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES`. **Not met:** that envelope carries only the `file`
part — no `visitId`, no 500-char `caption`, no `takenAt`, no `idempotencyKey` at maximum — and
there is no <16KB threshold assertion. So the exact regression this ticket names, a NEW FORM FIELD
pushing the envelope past 64KB, would still not fail a test. Status corrected 2026-08-27.
Size: S

## Why

`MULTIPART_OVERHEAD_BYTES = 64 * 1024` is a fixed allowance for the multipart envelope and form fields
surrounding an uploaded file. The arithmetic at both upload endpoints is `MAX_UPLOAD_BYTES +
MULTIPART_OVERHEAD_BYTES`, which means a file at exactly the documented 12MB limit is accepted only if
the TOTAL envelope (boundaries, headers, and all other form fields) fits within 64KB.

**Measured: an at-cap file inside a >64KB envelope is refused with 413 "the limit is 12MB" when the file
IS 12MB.** Both statements are true, and the request is correctly refused, but the reason given is wrong.
This was reached with a contrived 100KB filename during TURF-052 verification.

The realistic path is **added form fields**. `/api/photos` already takes:
- `visitId` (UUID, ~36 bytes)
- `caption` (up to 500 characters, potentially multi-byte)
- `takenAt` (ISO timestamp, ~24 bytes)
- `idempotencyKey` (UUID, ~36 bytes)

Today's envelope measures ~350-460 bytes, comfortably under 64KB. But the constant has never been asserted
against the form's actual size, so nothing prevents a future field from pushing it over — and the failure
mode is refusing a file AT the documented limit with a message that says the limit is 12MB.

## Options

**1. Assert the relationship in a test.** Build a real multipart envelope with all current form fields at
   their maximum values, measure its size excluding the file content, and assert it is under 64KB. This
   makes adding a field that violates the invariant fail the test.

**2. Derive the allowance from the form.** Compute the envelope size from the schema (sum of max lengths
   for all string fields, plus boundary overhead), add a margin (say 2×), and assert the result is under
   the Next config ceiling. More robust, harder to write.

**3. Raise the allowance to 128KB or 256KB.** Cheap, honest if the form will grow, but wastes headroom
   and does not prevent the problem from recurring.

**4. Change the refusal message when the file is at the cap but the envelope exceeds it.** Distinguishes
   "your file is too large" from "your file plus the request overhead is too large", which is more honest.
   Does not prevent the problem, only clarifies it.

## Recommendation

**Option 1 first, then 4 if the form is likely to grow.** A test that measures the real envelope and
asserts it is comfortably under 64KB (say <16KB) is cheap, non-vacuous, and makes the problem visible
before it reaches production. If the form grows toward 16KB, the test fails and prompts a deliberate
choice: raise the allowance, cap the form fields, or improve the message.

Option 4 is a polish that makes the rare failure clearer, but it does not prevent it.

## Acceptance criteria

- [ ] A test builds a real multipart envelope with all current form fields at their maximum schema-allowed
      values (e.g., 500-character caption for photos, longest valid filename), measures its size excluding
      the file, and asserts it is comfortably under `MULTIPART_OVERHEAD_BYTES` (suggest <16KB threshold)
- [ ] The test documents what happens when it fails: either raise the allowance or cap the form fields
- [ ] Run for both `/api/photos` and `/api/info-images`

## Notes

Found 2026-08-25 during TURF-052 verification. Low severity today — the form is nowhere near 64KB — but
the trajectory is real: form fields grow, and nothing asserts they stay within the allowance.

The 64KB figure itself is defensible: modern browsers and servers handle multipart envelopes up to several
MB without issue, so 64KB for non-file overhead is reasonable. The problem is that it is a claim rather
than a check.

Related: TURF-052 (the arithmetic and the allowance), TURF-022 (photo form fields), TURF-049 (info-images
form fields).
