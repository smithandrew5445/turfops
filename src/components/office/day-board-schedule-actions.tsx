import { isTerminalStatus } from '@/domain/visits/status'
import { VisitScheduleActions } from './visit-schedule-actions'
import type { CrewOption } from './visit-form-view-model'
import type { BoardStop } from './day-board-view-model'

// SCHEDULING, ON THE BOARD (TURF-024) — the one thing the board could not do.
//
// WHY IT HAD TO COME HERE. The board exists to answer "does anything need me right now". Until this
// ticket the answer to the commonest office scheduling action in this trade — it is raining, move
// the rest of the day — was "yes, and go somewhere else": identify which property the stop belongs
// to, navigate to that property, find the visit in its activity thread, act there. Three navigations
// per stop, on the screen that already named the stop.
//
// THE COMPONENT IS `conduit`'s, UNCHANGED AND UNFORKED. `VisitScheduleActions` encodes the domain
// rules — that a reschedule is a skip plus a NEW visit, that the skip reason is asked and never
// inferred, that billability for `customer_request` and `gate_locked_no_access` is asked with no
// default because defaulting either way quietly bills or forgives real money. Copying any of that
// onto the board would fork the rules, and a forked rule about money diverges silently. So this file
// is a WRAPPER: it decides where the controls sit and how hard they are to reach, and it decides
// nothing about what they do.
//
// ---------------------------------------------------------------------------
// JUDGEMENT CALL — inline per row, but behind one collapsed step
// ---------------------------------------------------------------------------
//
// The board's job is DENSITY, and its first job is the scan: a hold banner has to be the loudest
// thing on the screen. A per-row control that shouts as loudly as the hold would bury the signal the
// page exists to carry, and on eleven rows it would add eleven lines of link text above the one line
// that actually needs reading.
//
// So the controls are INLINE ON THE ROW — the subject is a visit and the row is where the owner just
// identified it, so a detail route would make them re-find a stop they had already found — but the
// whole group sits behind ONE closed disclosure per row, rendered as a small muted trigger that adds
// a single short line and no colour. Expanding it reveals `conduit`'s own two disclosures, so a
// completed form is three deliberate steps from the scan.
//
// WHY THAT IS THE RIGHT AMOUNT ON THIS SCREEN, and it is a different answer from the activity
// thread's for one reason: the board is DENSER, so a mis-click is likelier, but it is still an office
// user at a desktop rather than a gloved crew member on a tablet at 4am. The extra collapsed step is
// the whole of the additional protection, and it is aimed at the mis-click rather than at the
// decision. Beyond it, `conduit`'s judgement transfers intact and is not re-litigated here: still no
// `confirm()` dialog, because the reason select that starts on no valid value IS the accident guard
// and it is a better one — it produces the report the owner runs ("how many did we cancel because we
// booked them wrong"), which a dialog does not, and a cancel is recoverable in the way that matters
// (the visit is `canceled` with a reason and an actor, never deleted).
//
// ---------------------------------------------------------------------------
// WHY THIS IS RENDERED ONCE PER VISIT, AND ONLY IN THE CREW COLUMN
// ---------------------------------------------------------------------------
//
// A held stop appears twice on this page: in the "On hold" worklist at the top and again in its
// crew's column. The controls are attached only to the crew column, and not because the worklist
// does not deserve them — because `VisitScheduleActions` derives every field id from the visit id
// (`cancel-reason-<visitId>`), so rendering it twice for one visit would put duplicate ids in the
// document and point two `<label for>` attributes at the same target. That is a broken form for a
// screen-reader user, on the row whose whole purpose is that it must not be worked. The worklist
// stays what it is — a named list that links to the account, which is the thing the office actually
// has to fix — and the stop's scheduling control lives exactly once, where it is unambiguous.

/**
 * The board's scheduling controls for one stop, or nothing.
 *
 * Returns null for a terminal stop before `VisitScheduleActions` gets the chance to, so a completed
 * or skipped row does not render a disclosure trigger that opens onto nothing.
 *
 * ASKED OF THE DOMAIN MODULE, not restated. `isTerminalStatus` is the same predicate the actions
 * enforce with (`transitionVisitStatus` rejects a terminal `from`), so a sixth status or a change to
 * which statuses are terminal cannot leave this wrapper offering a control the server will refuse.
 * Retyping `status !== 'complete' && …` here would be a second copy of a rule about what may be
 * changed, which is exactly the fork this file exists to avoid.
 */
export function DayBoardScheduleActions({
  stop,
  crews,
}: {
  stop: BoardStop
  crews: readonly CrewOption[]
}) {
  if (isTerminalStatus(stop.status)) return null

  return (
    // A native <details>, keyboard operable and announced as a disclosure without JavaScript
    // (docs/standards.md § Accessibility: semantic HTML first). Nested inside it is `conduit`'s pair
    // of <details>, which is legal and is what keeps the row quiet until asked.
    <details className="mt-1">
      <summary className="inline-flex min-h-6 cursor-pointer items-center text-xs text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary">
        {/* Names both outcomes rather than a vague "Change". An owner scanning for the rain-day
            action should not have to open a control to learn whether it is the one they want, and
            "Reschedule" is the word they are looking for. */}
        Reschedule or cancel
      </summary>
      {/* `max-w-md` so a form opened inside a two-thirds column does not stretch its fields to the
          full column width — a date input 600px wide reads as a text field. */}
      <div className="mt-1 max-w-md">
        <VisitScheduleActions visitId={stop.visitId} status={stop.status} crews={crews} />
      </div>
    </details>
  )
}
